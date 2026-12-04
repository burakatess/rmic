import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, createTestDirectorate, E2E_TEST_PASSWORD } from './helpers/fixtures';
import { startFakeClamd } from './helpers/fake-clamd';
import { DocJobsService } from '../src/modules/documents/jobs/doc-jobs.service';

/**
 * Doküman Yönetimi — Aşama 2: yayın onayı yaşam döngüsü (gönder/geri çek/onayla=yayımla/reddet/arşivle/geri al),
 * görev ayrılığı (gönderen ve sürümü yükleyen karar veremez), nesne düzeyi paylaşım, içerik ve geçmiş,
 * Talepler & Onaylar iş kutusu entegrasyonu. Durum geçişleri gerçek uçlardan yapılır (DB'ye doğrudan yazılmaz).
 */
describe('E2E — Doküman Yönetimi yaşam döngüsü (Aşama 2)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let jobs: DocJobsService;
    let clamd: Awaited<ReturnType<typeof startFakeClamd>>;
    let storageDir: string;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });

    const upload = async (who: string, title: string, text = 'MADDE 1 - Amaç\nBu prosedür erişim yönetimini tanımlar.\nMADDE 2 - Kapsam\nTüm birimler.') => {
        const res = await http().post('/documents').set(as(who)).attach('file', Buffer.from(text), `${title.replace(/\W+/g, '-')}.txt`).field('title', title).expect(201);
        return res.body as { id: string; currentVersion: { id: string } };
    };
    const status = async (docId: string) => (await prisma.document.findUniqueOrThrow({ where: { id: docId } })).status;

    beforeAll(async () => {
        clamd = await startFakeClamd();
        storageDir = mkdtempSync(join(tmpdir(), 'doc-life-e2e-'));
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
        await prisma.role.update({ where: { id: roles.AUDITOR }, data: { permissions: ['document:view', 'document:create', 'document:edit', 'document:download'] } });
        await prisma.role.update({ where: { id: roles.AUDITEE }, data: { permissions: ['document:view', 'document:download'] } });
        for (const [key, role] of [['mgr', 'RISK_CONTROL_MANAGER'], ['mgr2', 'RISK_CONTROL_MANAGER'], ['aud', 'AUDITOR'], ['unit', 'AUDITEE']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `life-${key}@e2e.local`, firstName: key, lastName: 'Life' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `life-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => {
        await app.close();
        clamd.server.close();
        rmSync(storageDir, { recursive: true, force: true });
    });

    it('gönder → reddet → yeniden gönder → geri çek → gönder → yayımla; iş kutusu ve kararlar doğru akar', async () => {
        const doc = await upload('aud', 'Erişim Yönetimi Prosedürü');

        // taranmadan onaya gönderilemez
        const early = await http().post(`/documents/${doc.id}/submit`).set(as('aud')).send({}).expect(400);
        expect(early.body.message).toContain('temiz');
        await jobs.drain();

        // yetkisiz (document:edit yok) gönderemez
        await http().post(`/documents/${doc.id}/submit`).set(as('unit')).send({}).expect(403);

        await http().post(`/documents/${doc.id}/submit`).set(as('aud')).send({ note: 'İlk yayın' }).expect(201);
        expect(await status(doc.id)).toBe('IN_REVIEW');
        // onaydaki doküman silinemez (önce geri çekilmeli)
        await http().delete(`/documents/${doc.id}`).set(as('mgr')).send({ reason: 'Silme denemesi' }).expect(400);
        const appr = (await http().get(`/documents/${doc.id}/approvers`).set(as('aud')).expect(200)).body as { id: string }[];
        expect(appr.map(p => p.id).sort()).toEqual([id.mgr, id.mgr2].sort());

        // onaycının iş kutusu + sayaç
        const box = (await http().get('/workflow-approvals').set(as('mgr')).expect(200)).body;
        const item = box.items.find((i: any) => i.recordId === doc.id);
        expect(item).toMatchObject({ kind: 'DOCUMENT_REVIEW', link: `/documents/${doc.id}`, reason: 'İlk yayın', description: 'Erişim Yönetimi Prosedürü' });
        expect(item.requestedBy.id).toBe(id.aud);
        expect((await http().get('/workflow-approvals/count').set(as('mgr')).expect(200)).body.count).toBeGreaterThanOrEqual(1);
        // gönderenin iş kutusunda yok; "Taleplerim"de var
        expect((await http().get('/workflow-approvals').set(as('aud')).expect(200)).body.items).toHaveLength(0);
        const mine = (await http().get('/workflow-approvals/mine').set(as('aud')).expect(200)).body.items.find((i: any) => i.recordId === doc.id);
        expect(mine).toMatchObject({ kind: 'DOCUMENT_REVIEW', recordType: 'DOCUMENT', withdraw: { via: 'DOCUMENT' } });
        expect(mine.approvers.map((p: any) => p.id).sort()).toEqual([id.mgr, id.mgr2].sort());

        // yetkisiz onay / kısa gerekçeli ret
        await http().post(`/documents/${doc.id}/approve`).set(as('aud')).send({}).expect(403);
        await http().post(`/documents/${doc.id}/reject`).set(as('mgr')).send({ reason: 'kısa' }).expect(400);
        await http().post(`/documents/${doc.id}/reject`).set(as('mgr')).send({ reason: 'Madde 2 kapsamı eksik' }).expect(201);
        const rej = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
        expect(rej).toMatchObject({ status: 'DRAFT', rejectedById: id.mgr, rejectionReason: 'Madde 2 kapsamı eksik' });
        const dec1 = (await http().get('/workflow-approvals/mine').set(as('aud')).expect(200)).body.decisions;
        expect(dec1.find((d: any) => d.recordId === doc.id)).toMatchObject({ kind: 'DOCUMENT_REJECTED', reason: 'Madde 2 kapsamı eksik' });

        // yeniden gönder → ret kararı düşer; gönderen geri çeker; başkası geri çekemez
        await http().post(`/documents/${doc.id}/submit`).set(as('aud')).send({}).expect(201);
        expect((await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).rejectionReason).toBeNull();
        expect((await http().get('/workflow-approvals/mine').set(as('aud')).expect(200)).body.decisions.find((d: any) => d.recordId === doc.id)).toBeUndefined();
        await http().post(`/documents/${doc.id}/withdraw`).set(as('mgr')).expect(403);
        await http().post(`/documents/${doc.id}/withdraw`).set(as('aud')).expect(201);
        expect(await status(doc.id)).toBe('DRAFT');
        await http().post(`/documents/${doc.id}/withdraw`).set(as('aud')).expect(400);

        // yayımla
        await http().post(`/documents/${doc.id}/submit`).set(as('aud')).send({}).expect(201);
        await http().post(`/documents/${doc.id}/approve`).set(as('mgr')).send({}).expect(201);
        const pub = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
        expect(pub).toMatchObject({ status: 'PUBLISHED', approvedById: id.mgr, publishedVersionNo: 1 });
        expect(pub.publishedAt).toBeTruthy();
        // ikinci karar çakışır (durum değişmiş)
        await http().post(`/documents/${doc.id}/approve`).set(as('mgr2')).send({}).expect(400);
        expect((await http().get('/workflow-approvals').set(as('mgr')).expect(200)).body.items.find((i: any) => i.recordId === doc.id)).toBeUndefined();
        expect((await http().get('/workflow-approvals/mine').set(as('aud')).expect(200)).body.decisions.find((d: any) => d.recordId === doc.id)).toMatchObject({ kind: 'DOCUMENT_PUBLISHED' });

        // yayımlanmış Kurum İçi doküman herkese görünür; içerik ve geçmiş
        const unitView = (await http().get(`/documents/${doc.id}`).set(as('unit')).expect(200)).body;
        expect(unitView.can).toMatchObject({ edit: false, submit: false, decide: false });
        const content = (await http().get(`/documents/${doc.id}/versions/${doc.currentVersion.id}/content`).set(as('unit')).expect(200)).body;
        expect(JSON.stringify(content)).toContain('erişim yönetimini');
        const hist = (await http().get(`/documents/${doc.id}/history`).set(as('aud')).expect(200)).body as { action: string }[];
        const actions = hist.map(h => h.action);
        for (const a of ['DOCUMENT_CREATE', 'DOCUMENT_SUBMIT', 'DOCUMENT_REJECT', 'DOCUMENT_WITHDRAW', 'DOCUMENT_PUBLISH', 'DOCUMENT_SCAN_CLEAN']) expect(actions).toContain(a);
        expect(JSON.stringify(hist)).not.toContain('passwordHash');

        // arşivle / geri al
        await http().post(`/documents/${doc.id}/archive`).set(as('aud')).send({ reason: 'Yürürlükten kalktı' }).expect(403);
        await http().post(`/documents/${doc.id}/archive`).set(as('mgr')).send({ reason: 'Yürürlükten kalktı' }).expect(201);
        expect(await status(doc.id)).toBe('ARCHIVED');
        await http().post(`/documents/${doc.id}/submit`).set(as('aud')).send({}).expect(400);
        await http().post(`/documents/${doc.id}/restore`).set(as('mgr')).expect(201);
        expect(await status(doc.id)).toBe('DRAFT');
    });

    it('görev ayrılığı: gönderen de güncel sürümü yükleyen de karar veremez; üçüncü kişi yayımlar', async () => {
        const doc = await upload('mgr', 'Yedekleme Politikası');
        await jobs.drain();
        // gönderen = yükleyen = mgr
        await http().post(`/documents/${doc.id}/submit`).set(as('mgr')).send({}).expect(201);
        expect((await http().get(`/documents/${doc.id}/approve`).set(as('mgr'))).status).toBe(404); // GET yok
        const self = await http().post(`/documents/${doc.id}/approve`).set(as('mgr')).send({}).expect(403);
        expect(self.body.message).toContain('görev ayrılığı');
        await http().post(`/documents/${doc.id}/withdraw`).set(as('mgr')).expect(201);

        // aud'a düzenleme paylaşımı → aud gönderir; yükleyen mgr yine karar veremez
        await http().post(`/documents/${doc.id}/access`).set(as('mgr')).send({ userId: id.aud, canEdit: true }).expect(201);
        await http().post(`/documents/${doc.id}/submit`).set(as('aud')).send({}).expect(201);
        const up = await http().post(`/documents/${doc.id}/approve`).set(as('mgr')).send({}).expect(403);
        expect(up.body.message).toContain('yükleyen');
        expect((await http().get('/workflow-approvals').set(as('mgr')).expect(200)).body.items.find((i: any) => i.recordId === doc.id)).toBeUndefined();
        expect((await http().get('/workflow-approvals').set(as('mgr2')).expect(200)).body.items.find((i: any) => i.recordId === doc.id)).toBeTruthy();
        const appr = (await http().get(`/documents/${doc.id}/approvers`).set(as('aud')).expect(200)).body as { id: string }[];
        expect(appr.map(p => p.id)).toEqual([id.mgr2]);
        await http().post(`/documents/${doc.id}/approve`).set(as('mgr2')).send({}).expect(201);
        expect(await status(doc.id)).toBe('PUBLISHED');
    });

    it('incelemedeyken yeni sürüm yüklenirse doküman taslağa döner (onaylanan sürüm = yüklenen sürüm)', async () => {
        const doc = await upload('aud', 'Değişiklik Yönetimi Prosedürü');
        await jobs.drain();
        await http().post(`/documents/${doc.id}/submit`).set(as('aud')).send({}).expect(201);
        await http().post(`/documents/${doc.id}/versions`).set(as('aud')).attach('file', Buffer.from('MADDE 1 - Yeni metin'), 'v2.txt').expect(201);
        const d = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
        expect(d).toMatchObject({ status: 'DRAFT', submittedAt: null });
        await http().post(`/documents/${doc.id}/approve`).set(as('mgr')).send({}).expect(400);
    });

    it('nesne düzeyi paylaşım: kişi ve direktörlük; tekrar 409; geçersiz hedef 400; geri alınca erişim kalkar (IDOR 404)', async () => {
        const doc = await upload('aud', 'Gizli Taslak Çalışma');
        await http().get(`/documents/${doc.id}`).set(as('unit')).expect(404);

        await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({ userId: id.unit, directorateId: 'x' }).expect(400);
        await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({}).expect(400);
        await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({ userId: 'yok-boyle-biri' }).expect(400);
        await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({ directorateId: 'yok' }).expect(400);
        await http().post(`/documents/${doc.id}/access`).set(as('unit')).send({ userId: id.unit }).expect(403);

        const granted = (await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({ userId: id.unit }).expect(201)).body;
        const g = granted.access.find((x: any) => x.user?.id === id.unit);
        expect(g).toBeTruthy();
        await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({ userId: id.unit }).expect(409);
        const seen = (await http().get(`/documents/${doc.id}`).set(as('unit')).expect(200)).body;
        expect(seen.can.edit).toBe(false);

        const dir = await createTestDirectorate(prisma);
        await prisma.directorateMembership.create({ data: { userId: id.mgr2, directorateId: dir.id } as any }).catch(() => undefined);
        await http().post(`/documents/${doc.id}/access`).set(as('aud')).send({ directorateId: dir.id }).expect(201);

        await http().delete(`/documents/${doc.id}/access/${g.id}`).set(as('aud')).expect(200);
        await http().get(`/documents/${doc.id}`).set(as('unit')).expect(404);
        await http().delete(`/documents/${doc.id}/access/${g.id}`).set(as('aud')).expect(404);

        const logs = (await prisma.auditLog.findMany({ where: { entityId: doc.id } })).map(l => l.action);
        expect(logs.filter(a => a === 'DOCUMENT_ACCESS_GRANT')).toHaveLength(2);
        expect(logs).toContain('DOCUMENT_ACCESS_REVOKE');
    });

    it('içerik yalnız temiz sürüm için; görünmeyen dokümanın içeriği/geçmişi 404', async () => {
        const doc = await upload('aud', 'Taranmamış Doküman');
        const c = (await http().get(`/documents/${doc.id}/versions/${doc.currentVersion.id}/content`).set(as('aud')).expect(200)).body;
        expect(c).toMatchObject({ scanStatus: 'PENDING', chunks: [] });
        await http().get(`/documents/${doc.id}/versions/${doc.currentVersion.id}/content`).set(as('unit')).expect(404);
        await http().get(`/documents/${doc.id}/history`).set(as('unit')).expect(404);
    });
});
