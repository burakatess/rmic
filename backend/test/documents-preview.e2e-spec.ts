import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, E2E_TEST_PASSWORD } from './helpers/fixtures';
import { startFakeClamd } from './helpers/fake-clamd';
import { DocJobsService } from '../src/modules/documents/jobs/doc-jobs.service';
import { buildDocx } from '../src/modules/documents/testing/zip-builder';

/**
 * Doküman Yönetimi — uygulama içi görüntüleme: biçimli görünüm (Word/CSV/metin) `document:view`,
 * PDF'in tarayıcıda açılması `document:download` ister; taranmamış dosya gösterilmez; her gösterim loglanır.
 */
describe('Documents preview (e2e)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let jobs: DocJobsService;
    let clamd: Awaited<ReturnType<typeof startFakeClamd>>;
    let storageDir: string;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    const upload = (who: string, file: Buffer, name: string, title: string) =>
        http().post('/documents').set(as(who)).attach('file', file, name).field('title', title);
    const binary = (r: request.Test) => r.buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); });
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF');

    beforeAll(async () => {
        clamd = await startFakeClamd();
        storageDir = mkdtempSync(join(tmpdir(), 'doc-preview-e2e-'));
        process.env.CLAMAV_HOST = '127.0.0.1';
        process.env.CLAMAV_PORT = String(clamd.port);
        process.env.DOCUMENT_STORAGE_DIR = storageDir;
        process.env.DOC_WORKER_ENABLED = 'false';
        app = await createTestApp();
        prisma = app.get(PrismaService);
        jobs = app.get(DocJobsService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        await prisma.role.update({ where: { id: roles.AUDITOR }, data: { permissions: ['document:view', 'document:create', 'document:edit', 'document:download'] } });
        await prisma.role.update({ where: { id: roles.AUDITEE }, data: { permissions: ['document:view'] } });
        for (const [key, role] of [['aud', 'AUDITOR'], ['aud2', 'AUDITOR'], ['viewer', 'AUDITEE']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `pv-${key}@e2e.local`, firstName: key, lastName: 'Pv' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `pv-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => {
        await app.close();
        clamd.server.close();
        rmSync(storageDir, { recursive: true, force: true });
    });

    it('Word: tarama bitmeden gösterilmez; sonra biçimli görünüm döner ve loglanır; erişimi olmayan 404', async () => {
        const doc = (await upload('aud', buildDocx([['Heading1', 'Erişim Prosedürü'], ['', 'Talepler 3 iş günü içinde sonuçlandırılır.']]), 'prosedur.docx', 'Erişim Prosedürü').expect(201)).body;
        const v = doc.currentVersion.id;
        expect((await http().get(`/documents/${doc.id}/versions/${v}/preview`).set(as('aud')).expect(409)).body.message).toContain('görüntülenemez');
        await jobs.drain();

        const pv = (await http().get(`/documents/${doc.id}/versions/${v}/preview`).set(as('aud')).expect(200)).body;
        expect(pv).toMatchObject({ versionId: v, versionNo: 1, fileName: 'prosedur.docx', canOpenOriginal: true, preview: { kind: 'docx', truncated: false } });
        expect(pv.preview.blocks).toEqual([
            { type: 'p', heading: 1, runs: [{ t: 'Erişim Prosedürü' }] },
            { type: 'p', runs: [{ t: 'Talepler 3 iş günü içinde sonuçlandırılır.' }] },
        ]);
        const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'DOCUMENT_PREVIEW', entityId: v } });
        expect(log).toMatchObject({ userId: id.aud, actorType: 'USER', newValue: { documentId: doc.id, versionNo: 1, format: 'docx' } });

        await http().get(`/documents/${doc.id}/versions/${v}/preview`).set(as('aud2')).expect(404);
        // Tarayıcı görüntüleyicisi yalnız PDF için.
        await http().get(`/documents/${doc.id}/versions/${v}/preview/file`).set(as('aud')).expect(400);
    });

    it('PDF: görünüm yalnız sayfa bilgisini döner; dosya inline gelir ve loglanır; indirme izni yoksa açılmaz', async () => {
        const doc = (await upload('aud', PDF, 'politika.pdf', 'Politika PDF').expect(201)).body;
        const v = doc.currentVersion.id;
        await jobs.drain();
        await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({ userId: id.viewer }).expect(201);

        const pv = (await http().get(`/documents/${doc.id}/versions/${v}/preview`).set(as('aud')).expect(200)).body;
        expect(pv).toMatchObject({ canOpenOriginal: true, preview: { kind: 'pdf' } });
        expect(await prisma.auditLog.count({ where: { action: 'DOCUMENT_PREVIEW', entityId: v } })).toBe(0); // bayt gönderilmedi

        const f = await binary(http().get(`/documents/${doc.id}/versions/${v}/preview/file`).set(as('aud'))).expect(200);
        expect(f.headers['content-type']).toBe('application/pdf');
        expect(f.headers['content-disposition']).toMatch(/^inline;/);
        expect(f.headers['x-content-type-options']).toBe('nosniff');
        expect(f.headers['cache-control']).toContain('no-store');
        expect((f.body as Buffer).equals(PDF)).toBe(true);
        expect(await prisma.auditLog.findFirstOrThrow({ where: { action: 'DOCUMENT_PREVIEW', entityId: v } })).toMatchObject({ newValue: { format: 'pdf' } });

        const pvViewer = (await http().get(`/documents/${doc.id}/versions/${v}/preview`).set(as('viewer')).expect(200)).body;
        expect(pvViewer.canOpenOriginal).toBe(false);
        await http().get(`/documents/${doc.id}/versions/${v}/preview/file`).set(as('viewer')).expect(403);
    });

    it('CSV ve Markdown: tablo ve başlıklı metin görünümü', async () => {
        const csv = (await upload('aud', Buffer.from('Kontrol;Sıklık\nErişim gözden geçirme;6 ay\n"Yedek; test";Yıllık\n'), 'liste.csv', 'Kontrol listesi').expect(201)).body;
        const md = (await upload('aud', Buffer.from('# Amaç\n- Erişim yönetimi\n\nDüz metin'), 'not.md', 'Not').expect(201)).body;
        await jobs.drain();
        const c = (await http().get(`/documents/${csv.id}/versions/${csv.currentVersion.id}/preview`).set(as('aud')).expect(200)).body.preview;
        expect(c).toMatchObject({ kind: 'sheet', sheets: [{ name: 'CSV', rows: [['Kontrol', 'Sıklık'], ['Erişim gözden geçirme', '6 ay'], ['Yedek; test', 'Yıllık']] }] });
        const m = (await http().get(`/documents/${md.id}/versions/${md.currentVersion.id}/preview`).set(as('aud')).expect(200)).body.preview;
        expect(m).toEqual({ kind: 'text', format: 'md', truncated: false, blocks: [{ text: 'Amaç', heading: 1 }, { text: 'Erişim yönetimi', list: true }, { text: '' }, { text: 'Düz metin' }] });
    });
});
