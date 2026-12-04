import { BadRequestException, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../../../prisma';
import { DocumentsService } from '../../documents.service';
import type { RequestUser } from '../../documents.service';
import { ComparisonService } from '../comparison.service';
import { REPORT_FORMATS, REPORT_MIME, buildReportModel, reportFileName, type ComparisonReportModel, type ReportFormat } from './report-model';
import { renderHtml } from './render-html';
import { renderDocx } from './render-docx';
import { renderXlsx } from './render-xlsx';
import { renderPdf } from './render-pdf';

export const REPORT_AUDIT_ACTION = 'DOCUMENT_COMPARE_REPORT_EXPORT';
const FORMAT_LABEL: Record<ReportFormat, string> = { html: 'HTML', docx: 'Word (DOCX)', xlsx: 'Excel (XLSX)', pdf: 'PDF' };

export interface ReportFile { fileName: string; mimeType: string; data: Buffer }

/**
 * Karşılaştırma raporu (Aşama 5). Erişim karşılaştırmanın kendisiyle aynıdır (yalnız oluşturan,
 * sınıf tavanı, sürüm taraflarında güncel doküman erişimi — ComparisonService.loadOwned).
 * Rapor dosyası saklanmaz; her indirme yeniden üretilir ve denetim kaydına (içeriksiz) yazılır.
 * Geçmiş bu denetim kayıtlarından okunur.
 */
@Injectable()
export class ComparisonReportService {
    private readonly logger = new Logger(ComparisonReportService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly docs: DocumentsService,
        private readonly comparisons: ComparisonService,
    ) { }

    async model(user: RequestUser, id: string): Promise<ComparisonReportModel> {
        const a = await this.docs.actor(user);
        const header = await this.comparisons.loadOwned(a, id);
        if (header.status !== 'DONE') throw new BadRequestException('Tamamlanmamış karşılaştırmanın raporu alınamaz');
        const person = { select: { firstName: true, lastName: true } } as const;
        const [comparison, changes, aiRuns, me] = await Promise.all([
            this.prisma.docComparison.findUniqueOrThrow({
                where: { id },
                select: {
                    code: true, mode: true, status: true, sourceLabel: true, targetLabel: true, classification: true, summary: true,
                    contentPurgedAt: true, createdAt: true, finishedAt: true, createdBy: person,
                },
            }),
            this.prisma.docComparisonChange.findMany({
                where: { comparisonId: id }, orderBy: { seq: 'asc' },
                select: {
                    seq: true, kind: true, sourcePath: true, sourceHeading: true, sourceText: true, targetPath: true, targetHeading: true, targetText: true,
                    similarity: true, signals: true, signalDetail: true, review: true, reviewNote: true, reviewedAt: true, reviewedBy: person,
                    aiSeverity: true, aiCategory: true, aiExplanation: true, aiQuote: true, aiQuoteVerified: true,
                },
            }),
            this.prisma.docComparisonAiRun.findMany({
                where: { comparisonId: id }, orderBy: { createdAt: 'desc' }, take: 10,
                select: { status: true, model: true, external: true, sentChanges: true, skippedChanges: true, maskedCounts: true, rejected: true, summary: true, error: true, createdAt: true, finishedAt: true },
            }),
            this.prisma.user.findUnique({ where: { id: a.userId }, select: person.select }),
        ]);
        return buildReportModel({ comparison, changes, aiRuns, generatedBy: me, generatedAt: new Date() });
    }

    async export(user: RequestUser, id: string, format: ReportFormat, ctx: { ip?: string; userAgent?: string } = {}): Promise<ReportFile> {
        if (!REPORT_FORMATS.includes(format)) throw new BadRequestException('Geçersiz rapor biçimi');
        const m = await this.model(user, id);
        let data: Buffer;
        try {
            data = format === 'html' ? renderHtml(m)
                : format === 'docx' ? await renderDocx(m)
                    : format === 'xlsx' ? await renderXlsx(m)
                        : await renderPdf(m);
        } catch (err) {
            this.logger.error(`Rapor üretilemedi (${m.code}, ${format}): ${(err as Error).message}`);
            throw new InternalServerErrorException('Rapor dosyası üretilemedi');
        }
        const fileName = reportFileName(m.code, format);
        // Salt okuma olayı (iş verisi değişmez): denetim kaydı ayrı yazılır. İçerik yazılmaz; bütünlük için özet değeri.
        await this.prisma.auditLog.create({
            data: {
                userId: user.id, action: REPORT_AUDIT_ACTION, entityType: 'DocComparison', entityId: id, actorType: 'USER',
                ipAddress: ctx.ip ?? null, userAgent: ctx.userAgent ?? null,
                newValue: {
                    code: m.code, format, fileName, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'),
                    classification: m.classification, changes: m.changes.length, totalChanges: m.totalChanges, includesAi: m.ai.performed,
                },
            },
        });
        return { fileName, mimeType: REPORT_MIME[format], data };
    }

    /** Rapor geçmişi: bu karşılaştırma için alınan raporlar (denetim kayıtlarından). */
    async history(user: RequestUser, id: string) {
        const a = await this.docs.actor(user);
        await this.comparisons.loadOwned(a, id);
        const rows = await this.prisma.auditLog.findMany({
            where: { entityType: 'DocComparison', entityId: id, action: REPORT_AUDIT_ACTION },
            orderBy: { createdAt: 'desc' }, take: 50,
            select: { id: true, createdAt: true, newValue: true, user: { select: { firstName: true, lastName: true } } },
        });
        return rows.map(r => {
            const v = (r.newValue && typeof r.newValue === 'object' ? r.newValue : {}) as Record<string, unknown>;
            const format = String(v.format ?? '') as ReportFormat;
            return {
                id: r.id,
                createdAt: r.createdAt,
                format,
                formatLabel: FORMAT_LABEL[format] ?? format,
                fileName: typeof v.fileName === 'string' ? v.fileName : null,
                bytes: typeof v.bytes === 'number' ? v.bytes : null,
                sha256: typeof v.sha256 === 'string' ? v.sha256 : null,
                changes: typeof v.changes === 'number' ? v.changes : null,
                includesAi: v.includesAi === true,
                user: r.user ? `${r.user.firstName} ${r.user.lastName}` : null,
            };
        });
    }
}
