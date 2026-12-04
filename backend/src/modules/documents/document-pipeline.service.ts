import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocJob } from '@prisma/client';
import { PrismaService } from '../../prisma';
import { DocJobsService, FinalJobError, RetryableJobError } from './jobs/doc-jobs.service';
import { STORAGE_PROVIDER } from './storage/storage.provider';
import type { StorageProvider } from './storage/storage.provider';
import { clamPing, clamScan, clamVersion, ClamAvOptions, ScannerError, ScannerUnavailableError } from './scanning/clamav.client';
import { extractBlocks, ExtractionError } from './extraction/doc-extractor';
import { buildChunks } from './extraction/structure';
import { SUPPORTED_EXTENSIONS } from './security/file-inspector';
import { DocSettingsService } from './doc-settings.service';

export const JOB_SCAN = 'DOC_SCAN';
export const JOB_EXTRACT = 'DOC_EXTRACT';
export const UNSUPPORTED_MESSAGE = 'Bu dosya türünden metin çıkarılamıyor';
export const NO_TEXT_MESSAGE = 'Dosyada metin bulunamadı (taranmış görüntü olabilir; bu kurulumda OCR yok)';

/**
 * Yükleme sonrası hat: SCAN (ClamAV) → temizse CLEAN bölgesine taşı → EXTRACT (metin + bölüm parçaları).
 * Zararlı dosya karantinada kalır ve hiçbir yerde kullanılamaz. Tarayıcı erişilemezse dosya PENDING
 * bekler (temiz sayılmaz); son denemeden sonra ERROR olur ve yönetici yeniden tarama başlatabilir.
 * Her durum değişikliği aynı transaction'da SYSTEM denetim kaydıyla yazılır.
 */
@Injectable()
export class DocumentPipelineService implements OnModuleInit {
    private readonly logger = new Logger('DocPipeline');

    constructor(
        private readonly prisma: PrismaService,
        private readonly jobs: DocJobsService,
        private readonly settings: DocSettingsService,
        private readonly config: ConfigService,
        @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    ) { }

    onModuleInit() {
        this.jobs.register(JOB_SCAN, (job) => this.scan(job));
        this.jobs.register(JOB_EXTRACT, (job) => this.extract(job));
        this.jobs.onFinalFailureHook(async (job, message) => {
            const versionId = (job.payload as { versionId?: string })?.versionId;
            if (!versionId) return;
            if (job.type === JOB_SCAN) {
                await this.prisma.$transaction(async (tx) => {
                    const v = await tx.documentVersion.update({ where: { id: versionId }, data: { scanStatus: 'ERROR', scanDetail: message.slice(0, 300) } });
                    await tx.auditLog.create({ data: { action: 'DOCUMENT_SCAN_ERROR', entityType: 'DocumentVersion', entityId: v.id, actorType: 'SYSTEM', newValue: { documentId: v.documentId, detail: message.slice(0, 300) } } });
                });
            } else if (job.type === JOB_EXTRACT) {
                await this.prisma.documentVersion.update({ where: { id: versionId }, data: { extractStatus: 'FAILED', extractError: message.slice(0, 300) } });
            }
        });
    }

    scannerOptions(): ClamAvOptions | null {
        const host = this.config.get<string>('CLAMAV_HOST');
        if (!host) return null;
        return { host, port: Number(this.config.get<string>('CLAMAV_PORT') ?? 3310), timeoutMs: Number(this.config.get<string>('CLAMAV_TIMEOUT_MS') ?? 60000) };
    }

    /** Ayarlar/Genel Bakış için dürüst durum: yapılandırılmadı / erişilemiyor / çalışıyor. */
    async scannerStatus(): Promise<{ configured: boolean; reachable: boolean; version: string | null }> {
        const o = this.scannerOptions();
        if (!o) return { configured: false, reachable: false, version: null };
        const quick = { ...o, timeoutMs: 3000 };
        const reachable = await clamPing(quick);
        return { configured: true, reachable, version: reachable ? await clamVersion(quick) : null };
    }

    /**
     * Ortak tarama adımı (kalıcı sürüm ve geçici yükleme). Tarayıcı yoksa/erişilemezse yeniden denenir;
     * dosya o sürede karantinada kalır.
     */
    async scanBuffer(data: Buffer): Promise<{ status: 'CLEAN' } | { status: 'INFECTED'; signature: string }> {
        const opts = this.scannerOptions();
        if (!opts) throw new RetryableJobError('Virüs tarayıcı yapılandırılmadı (CLAMAV_HOST); dosya karantinada bekliyor');
        try {
            const verdict = await clamScan(opts, data);
            return verdict.status === 'INFECTED' ? { status: 'INFECTED', signature: verdict.signature } : { status: 'CLEAN' };
        } catch (e) {
            if (e instanceof ScannerUnavailableError) throw new RetryableJobError(`${e.message}; dosya karantinada bekliyor`);
            if (e instanceof ScannerError) throw new FinalJobError(e.message);
            throw e;
        }
    }

    /** Ortak metin çıkarma adımı. Çağıran desteklenen uzantıyı önceden denetler. */
    async extractChunks(data: Buffer, extension: string, ref: string) {
        const spec = SUPPORTED_EXTENSIONS[extension];
        if (!spec) throw new FinalJobError(UNSUPPORTED_MESSAGE);
        const { chunkMaxChars } = await this.settings.get();
        let result;
        try {
            result = await extractBlocks(data, spec.kind);
        } catch (e) {
            if (e instanceof ExtractionError) throw new FinalJobError(`Metin çıkarılamadı: ${e.message}`);
            this.logger.error(`Metin çıkarma hatası (${ref}): ${(e as Error).message}`);
            throw new FinalJobError('Metin çıkarılamadı: dosya okunamadı');
        }
        const chunks = buildChunks(result.blocks, chunkMaxChars);
        const charCount = chunks.reduce((n, c) => n + c.text.length, 0);
        return { chunks, charCount, result };
    }

    private versionIdOf(job: DocJob): string {
        const id = (job.payload as { versionId?: string })?.versionId;
        if (!id) throw new FinalJobError('İş yükü geçersiz');
        return id;
    }

    async scan(job: DocJob) {
        const versionId = this.versionIdOf(job);
        const v = await this.prisma.documentVersion.findUnique({ where: { id: versionId } });
        if (!v) throw new FinalJobError('Sürüm bulunamadı');
        if (v.scanStatus === 'CLEAN' || v.scanStatus === 'INFECTED') return { skipped: v.scanStatus };
        const data = await this.storage.get('QUARANTINE', v.storageKey);
        const verdict = await this.scanBuffer(data);
        if (verdict.status === 'INFECTED') {
            await this.prisma.$transaction(async (tx) => {
                await tx.documentVersion.update({ where: { id: v.id }, data: { scanStatus: 'INFECTED', scanDetail: verdict.signature, scannedAt: new Date() } });
                await tx.auditLog.create({ data: { action: 'DOCUMENT_SCAN_INFECTED', entityType: 'DocumentVersion', entityId: v.id, actorType: 'SYSTEM', newValue: { documentId: v.documentId, signature: verdict.signature, sha256: v.sha256 } } });
            });
            this.logger.warn(`Zararlı dosya karantinada: sürüm ${v.id} (${verdict.signature})`);
            return { status: 'INFECTED' };
        }
        // Önce dosyayı taşı, sonra durumu yaz: DB "CLEAN" diyorsa dosya mutlaka clean bölgesindedir.
        await this.storage.move(v.storageKey, 'QUARANTINE', 'CLEAN');
        await this.prisma.$transaction(async (tx) => {
            await tx.documentVersion.update({ where: { id: v.id }, data: { scanStatus: 'CLEAN', storageZone: 'CLEAN', scanDetail: null, scannedAt: new Date() } });
            await tx.auditLog.create({ data: { action: 'DOCUMENT_SCAN_CLEAN', entityType: 'DocumentVersion', entityId: v.id, actorType: 'SYSTEM', newValue: { documentId: v.documentId, sha256: v.sha256 } } });
            await this.jobs.enqueue(tx, { type: JOB_EXTRACT, payload: { versionId: v.id }, createdById: job.createdById, maxAttempts: 3 });
        });
        return { status: 'CLEAN' };
    }

    async extract(job: DocJob) {
        const versionId = this.versionIdOf(job);
        const v = await this.prisma.documentVersion.findUnique({ where: { id: versionId } });
        if (!v) throw new FinalJobError('Sürüm bulunamadı');
        if (v.scanStatus !== 'CLEAN' || v.storageZone !== 'CLEAN') throw new FinalJobError('Taranmamış dosyadan metin çıkarılmaz');
        if (!SUPPORTED_EXTENSIONS[v.extension]) {
            await this.prisma.documentVersion.update({ where: { id: v.id }, data: { extractStatus: 'UNSUPPORTED', extractError: UNSUPPORTED_MESSAGE } });
            return { status: 'UNSUPPORTED' };
        }
        const data = await this.storage.get('CLEAN', v.storageKey);
        const { chunks, charCount, result } = await this.extractChunks(data, v.extension, v.id);
        const noText = charCount === 0;
        await this.prisma.$transaction(async (tx) => {
            await tx.documentChunk.deleteMany({ where: { versionId: v.id } });
            if (chunks.length) await tx.documentChunk.createMany({ data: chunks.map(c => ({ ...c, versionId: v.id })) });
            await tx.documentVersion.update({
                where: { id: v.id },
                data: noText
                    ? { extractStatus: 'FAILED', extractError: NO_TEXT_MESSAGE, pageCount: result.pageCount ?? null, charCount: 0 }
                    : { extractStatus: 'DONE', extractError: null, pageCount: result.pageCount ?? null, charCount },
            });
            await tx.auditLog.create({ data: { action: noText ? 'DOCUMENT_EXTRACT_EMPTY' : 'DOCUMENT_EXTRACTED', entityType: 'DocumentVersion', entityId: v.id, actorType: 'SYSTEM', newValue: { documentId: v.documentId, chunks: chunks.length, charCount } } });
        });
        return { status: noText ? 'EMPTY' : 'DONE', chunks: chunks.length };
    }
}
