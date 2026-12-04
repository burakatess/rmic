import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { createHash } from 'crypto';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import ExcelJS from 'exceljs';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, E2E_TEST_PASSWORD } from './helpers/fixtures';
import { startFakeClamd } from './helpers/fake-clamd';
import { DocJobsService } from '../src/modules/documents/jobs/doc-jobs.service';
import { extractBlocks } from '../src/modules/documents/extraction/doc-extractor';

/**
 * Doküman Yönetimi — Aşama 5: karşılaştırma raporu (HTML/DOCX/XLSX/PDF) + rapor geçmişi.
 * Gerçek dosyalar üretilir ve geri okunur; erişim (izin, sahiplik), denetim kaydı (içeriksiz, sha256)
 * ve geçmiş doğrulanır. AI modeli çağrılmaz.
 */
describe('E2E — Doküman karşılaştırma raporu (Aşama 5)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let jobs: DocJobsService;
    let clamd: Awaited<ReturnType<typeof startFakeClamd>>;
    let storageDir: string;
    const tok: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    const binary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => cb(null, Buffer.concat(parts)));
    };

    const V1 = ['MADDE 1 - Amaç', 'Bu prosedür erişim yönetimini tanımlar.', 'MADDE 2 - Gözden geçirme', 'Ayrıcalıklı hesaplar 30 gün içinde gözden geçirilir.'].join('\n');
    const V2 = ['MADDE 1 - Amaç', 'Bu prosedür erişim yönetimini tanımlar.', 'MADDE 2 - Gözden geçirme', 'Ayrıcalıklı hesaplar 15 iş günü içinde gözden geçirilir.',
        'MADDE 3 - Ek', '=HYPERLINK("http://ornek.invalid","tıkla") <script>alert(1)</script> şğüıöç'].join('\n');

    const makeComparison = async (who: string, title: string, classification?: string) => {
        const req = http().post('/documents').set(as(who)).attach('file', Buffer.from(V1), 'v1.txt').field('title', title);
        if (classification) req.field('classification', classification);
        const doc = (await req.expect(201)).body;
        await jobs.drain();
        const v2 = (await http().post(`/documents/${doc.id}/versions`).set(as(who)).attach('file', Buffer.from(V2), 'v2.txt').expect(201)).body.currentVersion.id;
        await jobs.drain();
        const c = (await http().post('/document-comparisons').set(as(who)).send({ source: { versionId: doc.currentVersion.id }, target: { versionId: v2 } }).expect(201)).body;
        await jobs.drain();
        return (await http().get(`/document-comparisons/${c.id}`).set(as(who)).expect(200)).body;
    };
    const getReport = (who: string, id: string, format: string) =>
        http().get(`/document-comparisons/${id}/report?format=${format}`).set(as(who)).buffer(true).parse(binary);

    beforeAll(async () => {
        clamd = await startFakeClamd();
        storageDir = mkdtempSync(join(tmpdir(), 'doc-report-e2e-'));
        process.env.CLAMAV_HOST = '127.0.0.1';
        process.env.CLAMAV_PORT = String(clamd.port);
        process.env.DOCUMENT_STORAGE_DIR = storageDir;
        process.env.DOC_WORKER_ENABLED = 'false';
        app = await createTestApp();
        prisma = app.get(PrismaService);
        jobs = app.get(DocJobsService);

        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        const rcm = await prisma.role.findUniqueOrThrow({ where: { id: roles.RISK_CONTROL_MANAGER } });
        await prisma.role.update({ where: { id: rcm.id }, data: { permissions: [...((rcm.permissions as string[]) ?? []), 'document:*', 'scope:org'] } });
        await prisma.role.update({ where: { id: roles.AUDITOR }, data: { permissions: ['document:view', 'document:create', 'document:edit', 'document:compare', 'document:report:export'] } });
        await prisma.role.update({ where: { id: roles.AUDITEE }, data: { permissions: ['document:view', 'document:create', 'document:edit', 'document:compare'] } });
        for (const [key, role] of [['mgr', 'RISK_CONTROL_MANAGER'], ['aud', 'AUDITOR'], ['noexp', 'AUDITEE']] as const) {
            await createTestUser(prisma, roles[role], { email: `rep-${key}@e2e.local`, firstName: key, lastName: 'Rapor' });
            tok[key] = (await http().post('/auth/login').send({ email: `rep-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => {
        await app.close();
        clamd.server.close();
        rmSync(storageDir, { recursive: true, force: true });
    });

    it('dört biçim üretilir, geri okunur; denetim kaydı içeriksiz + sha256; geçmiş listelenir', async () => {
        const c = await makeComparison('aud', 'Erişim Prosedürü');
        const mod = c.changes.find((x: any) => x.kind === 'MODIFIED');
        await http().patch(`/document-comparisons/${c.id}/changes/${mod.id}`).set(as('aud')).send({ review: 'CONFIRMED', note: 'Süre kısaldı' }).expect(200);

        const html = await getReport('aud', c.id, 'html').expect(200);
        expect(html.headers['content-type']).toContain('text/html');
        expect(html.headers['content-disposition']).toContain(`attachment; filename="${c.code}-karsilastirma-raporu.html"`);
        expect(html.headers['cache-control']).toBe('private, no-store');
        const h = (html.body as Buffer).toString('utf8');
        expect(h).toContain('GİZLİLİK SINIFI: KURUM İÇİ');
        expect(h).not.toContain('<script>alert');
        expect(h).toContain('15 iş günü');
        expect(h).toContain('Süre kısaldı');
        expect(h).toContain('AI analizi yapılmadı');

        const docx = await getReport('aud', c.id, 'docx').expect(200);
        expect(docx.headers['content-type']).toContain('wordprocessingml');
        const dt = (await extractBlocks(docx.body, 'docx')).blocks.map(b => b.text).join('\n');
        expect(dt).toContain('şğüıöç');

        const xlsx = await getReport('aud', c.id, 'xlsx').expect(200);
        expect(xlsx.headers['content-type']).toContain('spreadsheetml');
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(xlsx.body);
        const vals: unknown[] = [];
        wb.getWorksheet('Değişiklikler')!.eachRow(r => r.eachCell(cell => vals.push(cell.value)));
        expect(vals.some(v => typeof v === 'string' && v.includes('=HYPERLINK'))).toBe(true);
        expect(vals.some(v => typeof v === 'string' && /^[=+\-@]/.test(v))).toBe(false);
        expect(vals.some(v => typeof v === 'object' && v !== null && 'formula' in (v as object))).toBe(false);

        const pdf = await getReport('aud', c.id, 'pdf').expect(200);
        expect(pdf.headers['content-type']).toBe('application/pdf');
        // PDF metni birim testinde pdf-parse ile okunur (pdfjs, Jest e2e'de VM modülleri ister); burada yapı ve gömülü yazı tipi.
        expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
        expect((pdf.body as Buffer).toString('latin1')).toContain('NotoSans');

        const logs = await prisma.auditLog.findMany({ where: { entityId: c.id, action: 'DOCUMENT_COMPARE_REPORT_EXPORT' }, orderBy: { createdAt: 'asc' } });
        expect(logs.map(l => (l.newValue as any).format)).toEqual(['html', 'docx', 'xlsx', 'pdf']);
        const pdfLog = logs[3].newValue as any;
        expect(pdfLog.sha256).toBe(createHash('sha256').update(pdf.body).digest('hex'));
        expect(pdfLog.bytes).toBe(pdf.body.length);
        expect(JSON.stringify(logs.map(l => l.newValue))).not.toContain('iş günü'); // içerik yazılmaz

        const hist = (await http().get(`/document-comparisons/${c.id}/reports`).set(as('aud')).expect(200)).body;
        expect(hist.map((x: any) => x.format)).toEqual(['pdf', 'xlsx', 'docx', 'html']);
        expect(hist[0]).toMatchObject({ formatLabel: 'PDF', fileName: `${c.code}-karsilastirma-raporu.pdf`, user: 'aud Rapor', includesAi: false });
    });

    it('yetki: izin yoksa 403, başkasının karşılaştırması 404, geçersiz biçim 400', async () => {
        const c = await makeComparison('aud', 'Yetki Testi');
        await getReport('noexp', c.id, 'pdf').expect(403);
        await http().get(`/document-comparisons/${c.id}/reports`).set(as('noexp')).expect(403);
        await getReport('mgr', c.id, 'pdf').expect(404);
        await http().get(`/document-comparisons/${c.id}/reports`).set(as('mgr')).expect(404);
        await getReport('aud', c.id, 'exe').expect(400);
        await getReport('aud', c.id, '').expect(400);
        expect(await prisma.auditLog.count({ where: { entityId: c.id, action: 'DOCUMENT_COMPARE_REPORT_EXPORT' } })).toBe(0);
    });

    it('Gizli karşılaştırma: işaret "GİZLİ", AI gönderilmeme nedeni raporda', async () => {
        const c = await makeComparison('mgr', 'Gizli Prosedür', 'CONFIDENTIAL');
        const h = (await getReport('mgr', c.id, 'html').expect(200)).body.toString('utf8');
        expect(h).toContain('GİZLİLİK SINIFI: GİZLİ');
        expect(h).toContain('hiçbir yapay zekâ modeline gönderilmez');
    });
});
