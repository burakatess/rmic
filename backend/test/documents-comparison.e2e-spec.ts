import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, E2E_TEST_PASSWORD } from './helpers/fixtures';
import { EICAR, startFakeClamd } from './helpers/fake-clamd';
import { DocJobsService } from '../src/modules/documents/jobs/doc-jobs.service';
import { TempUploadService } from '../src/modules/documents/comparison/temp-upload.service';

/**
 * Doküman Yönetimi — Aşama 3: deterministik karşılaştırma.
 * Sürüm↔sürüm ve geçici dosya↔sürüm karşılaştırması gerçek uçlar + gerçek iş kuyruğu (drain) ile;
 * erişim (yalnız oluşturan, okuma anında doküman erişimi), değerlendirme, silme ve süresi dolan
 * geçici dosyanın dosya + içerik temizliği.
 */
describe('E2E — Doküman karşılaştırma (Aşama 3)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let jobs: DocJobsService;
    let temps: TempUploadService;
    let clamd: Awaited<ReturnType<typeof startFakeClamd>>;
    let storageDir: string;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });

    const V1 = [
        'MADDE 1 - Amaç', 'Bu prosedür erişim yönetimini tanımlar.',
        'MADDE 2 - Gözden geçirme', 'Ayrıcalıklı hesaplar 30 gün içinde gözden geçirilir ve kayıt altına alınmalıdır.',
        'MADDE 3 - Kapsam', 'Tüm birimler ve dış hizmet sağlayıcılar kapsamdadır.',
    ].join('\n');
    const V2 = [
        'MADDE 1 - Amaç', 'Bu prosedür erişim yönetimini tanımlar.',
        'MADDE 2 - Gözden geçirme', 'Ayrıcalıklı hesaplar 15 iş günü içinde gözden geçirilir ve kayıt altına alınabilir.',
        'MADDE 4 - Yürürlük', 'Bu prosedür yayımı tarihinde yürürlüğe girer.',
    ].join('\n');

    const upload = async (who: string, title: string, text: string, classification?: string) => {
        const req = http().post('/documents').set(as(who)).attach('file', Buffer.from(text), `${title.replace(/\W+/g, '-')}.txt`).field('title', title);
        if (classification) req.field('classification', classification);
        return (await req.expect(201)).body as { id: string; currentVersion: { id: string } };
    };
    const addVersion = async (who: string, docId: string, text: string) =>
        (await http().post(`/documents/${docId}/versions`).set(as(who)).attach('file', Buffer.from(text), 'v2.txt').expect(201)).body as { currentVersion: { id: string } };
    const tempUpload = async (who: string, text: string, name = 'taslak.txt') =>
        (await http().post('/document-temp-uploads').set(as(who)).attach('file', Buffer.from(text), name).expect(201)).body as { id: string; scanStatus: string; ready: boolean; expiresAt: string };
    const compare = (who: string, source: object, target: object) => http().post('/document-comparisons').set(as(who)).send({ source, target });

    beforeAll(async () => {
        clamd = await startFakeClamd();
        storageDir = mkdtempSync(join(tmpdir(), 'doc-cmp-e2e-'));
        process.env.CLAMAV_HOST = '127.0.0.1';
        process.env.CLAMAV_PORT = String(clamd.port);
        process.env.DOCUMENT_STORAGE_DIR = storageDir;
        process.env.DOC_WORKER_ENABLED = 'false';
        app = await createTestApp();
        prisma = app.get(PrismaService);
        jobs = app.get(DocJobsService);
        temps = app.get(TempUploadService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        const rcm = await prisma.role.findUniqueOrThrow({ where: { id: roles.RISK_CONTROL_MANAGER } });
        await prisma.role.update({ where: { id: rcm.id }, data: { permissions: [...((rcm.permissions as string[]) ?? []), 'document:*', 'scope:org'] } });
        await prisma.role.update({ where: { id: roles.AUDITOR }, data: { permissions: ['document:view', 'document:create', 'document:edit', 'document:download', 'document:compare'] } });
        await prisma.role.update({ where: { id: roles.AUDITEE }, data: { permissions: ['document:view'] } });
        for (const [key, role] of [['mgr', 'RISK_CONTROL_MANAGER'], ['aud', 'AUDITOR'], ['aud2', 'AUDITOR'], ['unit', 'AUDITEE']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `cmp-${key}@e2e.local`, firstName: key, lastName: 'Cmp' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `cmp-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => {
        await app.close();
        clamd.server.close();
        rmSync(storageDir, { recursive: true, force: true });
    });

    it('sürüm ↔ sürüm: kuyrukta bekler, iş çalışınca bölüm farkı + işaretler; değerlendirme ve erişim', async () => {
        const doc = await upload('aud', 'Erişim Prosedürü', V1);
        const v1 = doc.currentVersion.id;

        // taranmamış / metni çıkarılmamış sürüm karşılaştırılamaz
        const early = await compare('aud', { versionId: v1 }, { versionId: v1 }).expect(400);
        expect(early.body.message).toMatch(/aynı|tarama/);
        await jobs.drain();
        const v2 = (await addVersion('aud', doc.id, V2)).currentVersion.id;
        const notReady = await compare('aud', { versionId: v1 }, { versionId: v2 }).expect(400);
        expect(notReady.body.message).toContain('Hedef');
        await jobs.drain();

        // girdi doğrulama: taraf boş / iki alan birden / aynı sürüm / bilinmeyen alan
        await compare('aud', {}, { versionId: v2 }).expect(400);
        await compare('aud', { versionId: v1, tempUploadId: 'x' }, { versionId: v2 }).expect(400);
        await compare('aud', { versionId: v1 }, { versionId: v1 }).expect(400);
        await http().post('/document-comparisons').set(as('aud')).send({ source: { versionId: v1 }, target: { versionId: v2 }, createdById: id.mgr }).expect(400);
        // yetkisiz (document:compare yok)
        await compare('unit', { versionId: v1 }, { versionId: v2 }).expect(403);

        const created = (await compare('aud', { versionId: v1 }, { versionId: v2 }).expect(201)).body;
        expect(created).toMatchObject({ status: 'QUEUED', mode: 'DETERMINISTIC', classification: 'INTERNAL', changes: [] });
        expect(created.code).toMatch(/^CMP-\d{4}-\d{4}$/);
        expect(created.sourceLabel).toContain('v1');
        expect(created.targetLabel).toContain('v2');

        await jobs.drain();
        const r = (await http().get(`/document-comparisons/${created.id}`).set(as('aud')).expect(200)).body;
        expect(r.status).toBe('DONE');
        expect(r.summary).toMatchObject({ unchanged: 1, modified: 1, removed: 1, added: 1, moved: 0 });
        const kinds = r.changes.map((c: any) => `${c.kind}:${c.targetPath ?? c.sourcePath}`);
        expect(kinds).toEqual(['UNCHANGED:Madde 1', 'MODIFIED:Madde 2', 'REMOVED:Madde 3', 'ADDED:Madde 4']);
        const mod = r.changes[1];
        expect(mod.signals).toEqual(expect.arrayContaining(['DEADLINE_CHANGE', 'OBLIGATION_CHANGE']));
        expect(mod.signalDetail.deadlines).toEqual({ removed: ['30 gün'], added: ['15 iş günü'] });
        expect(mod.ops.some((o: any) => o.op === 'del' && o.text.includes('30'))).toBe(true);
        expect(mod.sourceText).toContain('30 gün');
        expect(mod.targetText).toContain('15 iş günü');
        // değişmeyen bölümde yalnız hedef metni saklanır
        expect(r.changes[0].sourceText).toBeNull();
        expect(r.changes[0].targetText).toContain('erişim yönetimini');

        // değerlendirme
        const rev = (await http().patch(`/document-comparisons/${r.id}/changes/${mod.id}`).set(as('aud')).send({ review: 'CONFIRMED', note: 'Süre kısaldı — prosedür sahibine bildir' }).expect(200)).body;
        expect(rev).toMatchObject({ review: 'CONFIRMED', reviewNote: 'Süre kısaldı — prosedür sahibine bildir' });
        expect(rev.reviewedBy.id).toBe(id.aud);
        await http().patch(`/document-comparisons/${r.id}/changes/${r.changes[0].id}`).set(as('aud')).send({ review: 'CONFIRMED' }).expect(400);
        await http().patch(`/document-comparisons/${r.id}/changes/${mod.id}`).set(as('aud')).send({ review: 'BAD' }).expect(400);
        await http().patch(`/document-comparisons/${r.id}/changes/${mod.id}`).set(as('aud')).send({ review: 'OPEN' }).expect(200);

        // yalnız oluşturan görür (IDOR): doküman erişimi olan yönetici dahil
        await http().get(`/document-comparisons/${r.id}`).set(as('mgr')).expect(404);
        await http().patch(`/document-comparisons/${r.id}/changes/${mod.id}`).set(as('aud2')).send({ review: 'DISMISSED' }).expect(404);
        await http().delete(`/document-comparisons/${r.id}`).set(as('aud2')).expect(404);
        expect((await http().get('/document-comparisons').set(as('aud2')).expect(200)).body.total).toBe(0);
        const mine = (await http().get('/document-comparisons').set(as('aud')).expect(200)).body;
        expect(mine.data.map((c: any) => c.id)).toContain(r.id);
        expect(mine.data[0].changes).toBeUndefined();

        // denetim izi
        const logs = await prisma.auditLog.findMany({ where: { entityType: 'DocComparison', entityId: r.id }, orderBy: { createdAt: 'asc' } });
        expect(logs.map(l => l.action)).toEqual(['DOCUMENT_COMPARE_CREATE', 'DOCUMENT_COMPARE_DONE', 'DOCUMENT_COMPARE_CHANGE_REVIEW', 'DOCUMENT_COMPARE_CHANGE_REVIEW']);
        expect(logs[0].userId).toBe(id.aud);
        expect(logs[1].actorType).toBe('SYSTEM');

        // doküman erişimi kalkarsa (doküman silindi) sonuç okunamaz
        await http().delete(`/documents/${doc.id}`).set(as('mgr')).send({ reason: 'Erişim testi için silindi' }).expect(200);
        const gone = await http().get(`/document-comparisons/${r.id}`).set(as('aud')).expect(403);
        expect(gone.body.message).toContain('erişiminiz yok');

        // silme (yumuşak)
        await http().delete(`/document-comparisons/${r.id}`).set(as('aud')).expect(200);
        await http().get(`/document-comparisons/${r.id}`).set(as('aud')).expect(404);
        expect(await prisma.auditLog.count({ where: { action: 'DOCUMENT_COMPARE_DELETE', entityId: r.id } })).toBe(1);
    });

    it('görünmeyen (Gizli) sürüm karşılaştırmaya konamaz', async () => {
        const secret = await upload('mgr', 'Gizli Prosedür', V1, 'CONFIDENTIAL');
        const mine = await upload('aud', 'Açık Prosedür', V1);
        await jobs.drain();
        const res = await compare('aud', { versionId: mine.currentVersion.id }, { versionId: secret.currentVersion.id }).expect(400);
        expect(res.body.message).toContain('bulunamadı');
    });

    it('geçici dosya ↔ sürüm: tarama + çıkarma + karşılaştırma tek kuyrukta; geçici dosya yalnız yükleyene görünür', async () => {
        const doc = await upload('aud', 'Bilgi Güvenliği Politikası', V1);
        await jobs.drain();
        const t = await tempUpload('aud', V2);
        expect(t).toMatchObject({ scanStatus: 'PENDING', ready: false });
        const hours = (new Date(t.expiresAt).getTime() - Date.now()) / 3600_000;
        expect(hours).toBeGreaterThan(23.9);
        expect(hours).toBeLessThanOrEqual(24);

        // başkası göremez / silemez / karşılaştırmada kullanamaz
        await http().get(`/document-temp-uploads/${t.id}`).set(as('aud2')).expect(404);
        await http().delete(`/document-temp-uploads/${t.id}`).set(as('aud2')).expect(404);
        expect((await compare('aud2', { tempUploadId: t.id }, { versionId: doc.currentVersion.id }).expect(400)).body.message).toContain('geçici dosya bulunamadı');
        await http().post('/document-temp-uploads').set(as('unit')).attach('file', Buffer.from(V2), 'x.txt').expect(403);

        // tarama bitmeden oluşturulabilir; iş dosyayı bekler
        const c = (await compare('aud', { versionId: doc.currentVersion.id }, { tempUploadId: t.id }).expect(201)).body;
        expect(c.status).toBe('QUEUED');
        expect(c.targetLabel).toBe('Geçici dosya: taslak.txt');
        await jobs.drain();
        const tt = (await http().get(`/document-temp-uploads/${t.id}`).set(as('aud')).expect(200)).body;
        expect(tt).toMatchObject({ scanStatus: 'CLEAN', extractStatus: 'DONE', ready: true });
        const r = (await http().get(`/document-comparisons/${c.id}`).set(as('aud')).expect(200)).body;
        expect(r.status).toBe('DONE');
        expect(r.summary).toMatchObject({ modified: 1, added: 1, removed: 1 });
        expect((await http().get('/document-temp-uploads').set(as('aud')).expect(200)).body.map((x: any) => x.id)).toContain(t.id);
    });

    it('zararlı geçici dosya: karantinada kalır, bekleyen karşılaştırma okunur hatayla başarısız olur', async () => {
        const doc = await upload('aud', 'Yedekleme Prosedürü', V1);
        await jobs.drain();
        const bad = await tempUpload('aud', `MADDE 1 - Amaç\n${EICAR}`, 'zararli.txt');
        const c = (await compare('aud', { versionId: doc.currentVersion.id }, { tempUploadId: bad.id }).expect(201)).body;
        await jobs.drain();
        const row = await prisma.docTempUpload.findUniqueOrThrow({ where: { id: bad.id } });
        expect(row).toMatchObject({ scanStatus: 'INFECTED', storageZone: 'QUARANTINE' });
        expect(existsSync(join(storageDir, 'quarantine', row.storageKey))).toBe(true);
        expect(existsSync(join(storageDir, 'clean', row.storageKey))).toBe(false);
        const r = (await http().get(`/document-comparisons/${c.id}`).set(as('aud')).expect(200)).body;
        expect(r).toMatchObject({ status: 'FAILED', changes: [] });
        expect(r.error).toContain('zararlı');
        // tarandıktan sonra yeni karşılaştırma doğrudan reddedilir
        expect((await compare('aud', { versionId: doc.currentVersion.id }, { tempUploadId: bad.id }).expect(400)).body.message).toContain('zararlı');
    });

    it('süresi dolan geçici dosya: iki bölgeden dosya + parçalar silinir, karşılaştırma metinleri temizlenir, özet kalır', async () => {
        const doc = await upload('aud', 'Değişiklik Yönetimi Prosedürü', V1);
        await jobs.drain();
        const v2 = (await addVersion('aud', doc.id, V2)).currentVersion.id;
        const t = await tempUpload('aud', V2, 'gecici-v2.txt');
        const withTemp = (await compare('aud', { versionId: doc.currentVersion.id }, { tempUploadId: t.id }).expect(201)).body;
        await jobs.drain();
        const versionsOnly = (await compare('aud', { versionId: doc.currentVersion.id }, { versionId: v2 }).expect(201)).body;
        await jobs.drain();

        const row = await prisma.docTempUpload.findUniqueOrThrow({ where: { id: t.id } });
        const cleanPath = join(storageDir, 'clean', row.storageKey);
        expect(existsSync(cleanPath)).toBe(true);
        expect(await prisma.docTempChunk.count({ where: { tempUploadId: t.id } })).toBeGreaterThan(0);
        const before = (await http().get(`/document-comparisons/${withTemp.id}`).set(as('aud')).expect(200)).body;
        expect(before.changes.length).toBeGreaterThan(0);

        // süresi dolmadan temizlik bir şey silmez
        expect(await temps.cleanupExpired(new Date())).toBe(0);
        expect(existsSync(cleanPath)).toBe(true);

        // saklama süresi (24 saat) sonrası
        const removed = await temps.cleanupExpired(new Date(Date.now() + 25 * 3600_000));
        expect(removed).toBeGreaterThanOrEqual(1);
        expect(existsSync(cleanPath)).toBe(false);
        expect(existsSync(join(storageDir, 'quarantine', row.storageKey))).toBe(false);
        expect(await prisma.docTempUpload.findUnique({ where: { id: t.id } })).toBeNull();
        expect(await prisma.docTempChunk.count({ where: { tempUploadId: t.id } })).toBe(0);
        expect(await prisma.docComparisonChange.count({ where: { comparisonId: withTemp.id } })).toBe(0);

        const after = (await http().get(`/document-comparisons/${withTemp.id}`).set(as('aud')).expect(200)).body;
        expect(after).toMatchObject({ status: 'DONE', changes: [], targetTempId: null, targetLabel: 'Geçici dosya: gecici-v2.txt' });
        expect(after.contentPurgedAt).toBeTruthy();
        expect(after.summary).toEqual(before.summary);
        await http().get(`/document-temp-uploads/${t.id}`).set(as('aud')).expect(404);

        // geçici dosya kullanmayan karşılaştırma etkilenmez
        const vo = (await http().get(`/document-comparisons/${versionsOnly.id}`).set(as('aud')).expect(200)).body;
        expect(vo.contentPurgedAt).toBeNull();
        expect(vo.changes.length).toBeGreaterThan(0);

        const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'DOCUMENT_TEMP_EXPIRED', entityId: t.id } });
        expect(log.actorType).toBe('SYSTEM');
        expect(JSON.stringify(log.newValue)).toContain(withTemp.id);
        // kalıcı doküman dosyaları dokunulmaz
        const ver = await prisma.documentVersion.findUniqueOrThrow({ where: { id: v2 } });
        expect(existsSync(join(storageDir, 'clean', ver.storageKey))).toBe(true);
    });

    it('kullanıcı geçici dosyasını silebilir; dosya diskten kalkar ve denetim izi yazılır', async () => {
        const t = await tempUpload('aud', V1, 'silinecek.txt');
        await jobs.drain();
        const row = await prisma.docTempUpload.findUniqueOrThrow({ where: { id: t.id } });
        await http().delete(`/document-temp-uploads/${t.id}`).set(as('aud')).expect(200);
        expect(existsSync(join(storageDir, 'clean', row.storageKey))).toBe(false);
        expect(await prisma.docTempUpload.findUnique({ where: { id: t.id } })).toBeNull();
        const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'DOCUMENT_TEMP_DELETE', entityId: t.id } });
        expect(log.userId).toBe(id.aud);
    });
});
