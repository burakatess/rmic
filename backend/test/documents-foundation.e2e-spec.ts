import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, E2E_TEST_PASSWORD } from './helpers/fixtures';
import { startFakeClamd, EICAR } from './helpers/fake-clamd';
import { DocJobsService } from '../src/modules/documents/jobs/doc-jobs.service';
import { DocumentsService } from '../src/modules/documents/documents.service';
import { buildDocx } from '../src/modules/documents/testing/zip-builder';

/**
 * Doküman Yönetimi — Aşama 1 (temel): güvenli yükleme hattı, karantina/tarama, metin çıkarma,
 * sürümleme, tam metin arama, nesne düzeyi erişim (sınıf + kapsam), denetim izi.
 * Virüs tarayıcı: protokol uyumlu sahte clamd (gerçek ClamAV ayrıca canlı konteynerle doğrulanır).
 */
describe('E2E — Doküman Yönetimi temel (Aşama 1)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let jobs: DocJobsService;
    let clamd: Awaited<ReturnType<typeof startFakeClamd>>;
    let storageDir: string;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });

    const policyDocx = (extra = '') => buildDocx([
        ['Heading1', 'Erişim Yönetimi Politikası'],
        ['', 'MADDE 1 - Amaç'],
        ['', 'Bu politikanın amacı bilgi sistemlerine erişimin yetkilendirilmesidir.'],
        ['', 'MADDE 2 - Kapsam'],
        ['', `Tüm çalışanlar ve tedarikçiler kapsamdadır. ${extra}`],
    ]);
    const upload = (who: string, file: Buffer, name: string, fields: Record<string, string> = {}) => {
        let r = http().post('/documents').set(as(who)).attach('file', file, name);
        for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
        return r;
    };

    beforeAll(async () => {
        clamd = await startFakeClamd();
        storageDir = mkdtempSync(join(tmpdir(), 'doc-e2e-'));
        process.env.CLAMAV_HOST = '127.0.0.1';
        process.env.CLAMAV_PORT = String(clamd.port);
        process.env.DOCUMENT_STORAGE_DIR = storageDir;
        process.env.DOC_WORKER_ENABLED = 'false';
        app = await createTestApp();
        prisma = app.get(PrismaService);
        jobs = app.get(DocJobsService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        // Test rollerine doküman izinleri (system-roles.ts varsayılanlarıyla aynı).
        const rcm = await prisma.role.findUniqueOrThrow({ where: { id: roles.RISK_CONTROL_MANAGER } });
        await prisma.role.update({ where: { id: rcm.id }, data: { permissions: [...((rcm.permissions as string[]) ?? []), 'document:*', 'scope:org'] } });
        await prisma.role.update({ where: { id: roles.AUDITOR }, data: { permissions: ['document:view', 'document:create', 'document:edit', 'document:download', 'document:compare'] } });
        await prisma.role.update({ where: { id: roles.AUDITEE }, data: { permissions: ['document:view', 'document:download'] } });
        for (const [key, role] of [['admin', 'SYSTEM_ADMIN'], ['mgr', 'RISK_CONTROL_MANAGER'], ['aud', 'AUDITOR'], ['aud2', 'AUDITOR'], ['unit', 'AUDITEE']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `doc-${key}@e2e.local`, firstName: key, lastName: 'Doc' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `doc-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => {
        await app.close();
        clamd.server.close();
        rmSync(storageDir, { recursive: true, force: true });
    });

    it('yükleme → karantina (indirilemez) → tarama temiz → metin ve bölümler çıkarılır → indirilebilir', async () => {
        const res = await upload('aud', policyDocx(), 'erisim-politikasi.docx', { title: 'Erişim Yönetimi Politikası', docType: 'POLICY', tags: 'erişim, BT' }).expect(201);
        const doc = res.body;
        expect(doc.code).toMatch(/^DOC-\d{4}-0001$/);
        expect(doc).toMatchObject({ status: 'DRAFT', classification: 'INTERNAL', classificationLabel: 'Kurum İçi', tags: ['erişim', 'BT'], ownerId: id.aud });
        expect(doc.currentVersion).toMatchObject({ versionNo: 1, scanStatus: 'PENDING', usable: false, extension: '.docx', fileName: 'erisim-politikasi.docx' });
        expect(doc.currentVersion.sha256).toMatch(/^[a-f0-9]{64}$/);
        expect(doc.duplicates).toEqual([]);
        const v = await prisma.documentVersion.findUniqueOrThrow({ where: { id: doc.currentVersion.id } });
        expect(existsSync(join(storageDir, 'quarantine', v.storageKey))).toBe(true);
        expect(v.storageKey).not.toContain('erisim');

        await http().get(`/documents/${doc.id}/versions/${v.id}/download`).set(as('aud')).expect(409);

        expect(await jobs.drain()).toBe(2); // tarama + metin çıkarma
        const after = await prisma.documentVersion.findUniqueOrThrow({ where: { id: v.id }, include: { chunks: { orderBy: { seq: 'asc' } } } });
        expect(after).toMatchObject({ scanStatus: 'CLEAN', storageZone: 'CLEAN', extractStatus: 'DONE' });
        expect(existsSync(join(storageDir, 'quarantine', v.storageKey))).toBe(false);
        expect(existsSync(join(storageDir, 'clean', v.storageKey))).toBe(true);
        expect(after.chunks.map(c => c.sectionPath)).toEqual(['Erişim Yönetimi Politikası', 'Madde 1', 'Madde 2']);

        const dl = await http().get(`/documents/${doc.id}/versions/${v.id}/download`).set(as('aud')).buffer(true).parse((r, cb) => { const b: Buffer[] = []; r.on('data', (c: Buffer) => b.push(c)); r.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
        expect(dl.headers['content-disposition']).toContain('attachment');
        expect(dl.headers['x-content-type-options']).toBe('nosniff');
        expect((dl.body as Buffer).length).toBe(v.sizeBytes);

        const actions = (await prisma.auditLog.findMany({ where: { OR: [{ entityId: doc.id }, { entityId: v.id }] }, orderBy: { createdAt: 'asc' } })).map(l => l.action);
        expect(actions).toEqual(['DOCUMENT_CREATE', 'DOCUMENT_SCAN_CLEAN', 'DOCUMENT_EXTRACTED', 'DOCUMENT_DOWNLOAD']);
    });

    it('zararlı dosya (EICAR) karantinada kalır, indirilemez, metni çıkarılmaz', async () => {
        const res = await upload('aud', Buffer.from(`Test dosyasi\n${EICAR}\n`), 'eicar.txt', { title: 'Zararlı test dosyası' }).expect(201);
        await jobs.drain();
        const v = await prisma.documentVersion.findUniqueOrThrow({ where: { id: res.body.currentVersion.id }, include: { chunks: true } });
        expect(v).toMatchObject({ scanStatus: 'INFECTED', storageZone: 'QUARANTINE', scanDetail: 'Win.Test.EICAR_HDB-1', extractStatus: 'PENDING' });
        expect(v.chunks).toHaveLength(0);
        expect(existsSync(join(storageDir, 'quarantine', v.storageKey))).toBe(true);
        const r = await http().get(`/documents/${res.body.id}/versions/${v.id}/download`).set(as('aud')).expect(409);
        expect(r.body.message).toContain('karantinada');
        expect(await prisma.auditLog.count({ where: { entityId: v.id, action: 'DOCUMENT_SCAN_INFECTED' } })).toBe(1);
    });

    it('tarayıcı erişilemezse dosya temiz sayılmaz: PENDING kalır, iş yeniden denenir; son denemede ERROR', async () => {
        const port = process.env.CLAMAV_PORT;
        process.env.CLAMAV_PORT = '1';
        try {
            const res = await upload('aud', Buffer.from('MADDE 1 - Tarayıcı kapalı senaryosu'), 'kapali.txt', { title: 'Tarayıcı kapalı' }).expect(201);
            const vId = res.body.currentVersion.id;
            await jobs.drain();
            expect((await prisma.documentVersion.findUniqueOrThrow({ where: { id: vId } })).scanStatus).toBe('PENDING');
            const job = await prisma.docJob.findFirstOrThrow({ where: { type: 'DOC_SCAN', payload: { path: ['versionId'], equals: vId } } });
            expect(job).toMatchObject({ status: 'QUEUED', attempts: 1 });
            expect(job.error).toContain('karantinada bekliyor');
            // son deneme: hemen çalıştırılabilir yap
            await prisma.docJob.update({ where: { id: job.id }, data: { attempts: job.maxAttempts - 1, runAfter: new Date() } });
            await jobs.drain();
            expect(await prisma.documentVersion.findUniqueOrThrow({ where: { id: vId } })).toMatchObject({ scanStatus: 'ERROR', storageZone: 'QUARANTINE' });
            expect((await prisma.docJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('FAILED');
            // yeniden tarama yalnız ayar yetkilisi; tarayıcı geri gelince temizlenir
            await http().post(`/documents/${res.body.id}/versions/${vId}/rescan`).set(as('aud')).expect(403);
            process.env.CLAMAV_PORT = port;
            await http().post(`/documents/${res.body.id}/versions/${vId}/rescan`).set(as('mgr')).expect(201);
            await jobs.drain();
            expect((await prisma.documentVersion.findUniqueOrThrow({ where: { id: vId } })).scanStatus).toBe('CLEAN');
        } finally {
            process.env.CLAMAV_PORT = port;
        }
    });

    it('girdi doğrulama: tür/içerik uyuşmazlığı, eski biçim, bilinmeyen alan, geçersiz sahip/direktörlük, eksik dosya', async () => {
        expect((await upload('aud', Buffer.from('%PDF-1.4 sahte'), 'x.docx', { title: 'Uyuşmaz' }).expect(400)).body.message).toContain('uyuşmuyor');
        expect((await upload('aud', Buffer.from('x'), 'eski.doc', { title: 'Eski biçim' }).expect(400)).body.message).toContain('LibreOffice');
        await upload('aud', policyDocx(), 'a.docx', { title: 'Bilinmeyen alan', hacker: '1' }).expect(400);
        await upload('aud', policyDocx(), 'a.docx', { title: 'Kod verme', code: 'DOC-1999-0001' }).expect(400);
        expect((await upload('aud', policyDocx('s'), 'a.docx', { title: 'Sahip yok', ownerId: 'yok' }).expect(400)).body.message).toContain('Geçersiz sahip');
        expect((await upload('aud', policyDocx('d'), 'a.docx', { title: 'Direktörlük yok', directorateId: 'yok' }).expect(400)).body.message).toContain('Geçersiz direktörlük');
        await http().post('/documents').set(as('aud')).field('title', 'Dosyasız').expect(400);
        await upload('aud', policyDocx(), 'a.docx', { title: 'x' }).expect(400); // başlık kısa
    });

    it('yetki: izin yoksa 403; sınıf tavanı aşılırsa 403; görünmeyen kayıt 404 (IDOR)', async () => {
        await upload('unit', policyDocx('u'), 'a.docx', { title: 'Birim yüklemesi' }).expect(403);
        expect((await upload('aud', policyDocx('g'), 'gizli.docx', { title: 'Gizli belge', classification: 'CONFIDENTIAL' }).expect(403)).body.message).toContain('Gizli');
        const secret = (await upload('mgr', policyDocx('cg'), 'cok-gizli.docx', { title: 'Çok gizli strateji', classification: 'SECRET' }).expect(201)).body;
        const draft = (await upload('aud', policyDocx('taslak'), 'taslak.docx', { title: 'Denetçi taslağı' }).expect(201)).body;
        await jobs.drain();

        // birim kullanıcısı: başkasının taslağını ve çok gizliyi göremez — varlığı da açıklanmaz
        await http().get(`/documents/${draft.id}`).set(as('unit')).expect(404);
        await http().get(`/documents/${secret.id}`).set(as('unit')).expect(404);
        await http().get(`/documents/${secret.id}`).set(as('aud')).expect(404);
        await http().get(`/documents/${draft.id}/versions/${draft.currentVersion.id}/download`).set(as('unit')).expect(404);
        const unitList = (await http().get('/documents?pageSize=100').set(as('unit')).expect(200)).body;
        expect(unitList.data.map((d: any) => d.id)).not.toContain(draft.id);
        // başka denetçi (kapsamsız) de göremez; düzenleyemez
        await http().get(`/documents/${draft.id}`).set(as('aud2')).expect(404);
        await http().patch(`/documents/${draft.id}`).set(as('aud2')).send({ title: 'Ele geçirme' }).expect(404);

        // yayımlanmış Kurum İçi doküman herkese açık; yayımlanmış Çok Gizli değil
        await prisma.document.update({ where: { id: draft.id }, data: { status: 'PUBLISHED' } });
        await prisma.document.update({ where: { id: secret.id }, data: { status: 'PUBLISHED' } });
        const seen = (await http().get(`/documents/${draft.id}`).set(as('unit')).expect(200)).body;
        expect(seen).toMatchObject({ canEdit: false, canDownload: true });
        await http().get(`/documents/${secret.id}`).set(as('unit')).expect(404);
        await http().patch(`/documents/${draft.id}`).set(as('unit')).send({ title: 'Birim düzenleme' }).expect(403);
        // kurum geneli yönetici hepsini görür
        await http().get(`/documents/${secret.id}`).set(as('mgr')).expect(200);
        const meta = (await http().get('/documents/meta').set(as('unit')).expect(200)).body;
        expect(meta.classifications.map((c: any) => c.value)).toEqual(['PUBLIC', 'INTERNAL']);
        expect(meta.scanner).toMatchObject({ configured: true, reachable: true });
    });

    it('nesne erişimi: direktörlük üyeliği görüntüleme verir, düzenleme vermez; canEdit erişimi düzenleme verir', async () => {
        const dir = await prisma.directorate.create({ data: { name: 'Doküman Direktörlüğü', code: 'DOC-DIR' } });
        await prisma.directorateMembership.create({ data: { userId: id.aud2, directorateId: dir.id } });
        const d = (await upload('aud', policyDocx('dir'), 'dir.docx', { title: 'Direktörlük dokümanı', directorateId: dir.id }).expect(201)).body;
        await http().get(`/documents/${d.id}`).set(as('aud2')).expect(200);
        await http().patch(`/documents/${d.id}`).set(as('aud2')).send({ title: 'Düzenleme denemesi' }).expect(403);
        await prisma.documentAccess.create({ data: { documentId: d.id, userId: id.aud2, canEdit: true, createdById: id.mgr } });
        const upd = (await http().patch(`/documents/${d.id}`).set(as('aud2')).send({ title: 'Erişimle düzenlendi', classification: 'PUBLIC' }).expect(200)).body;
        expect(upd).toMatchObject({ title: 'Erişimle düzenlendi', classification: 'PUBLIC', canEdit: true });
        const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: d.id, action: 'DOCUMENT_CLASSIFICATION_CHANGE' } });
        expect(log).toMatchObject({ userId: id.aud2, oldValue: { title: 'Direktörlük dokümanı', classification: 'INTERNAL' }, newValue: { title: 'Erişimle düzenlendi', classification: 'PUBLIC' } });
    });

    it('sürümleme: aynı içerik 409; yeni sürüm taslağa döndürür, tarama sırasına girer; tam metin arama içerikte bulur', async () => {
        const d = (await upload('aud', policyDocx('ilk'), 'surum.docx', { title: 'Sürümlü politika' }).expect(201)).body;
        await jobs.drain();
        await prisma.document.update({ where: { id: d.id }, data: { status: 'PUBLISHED' } });
        await http().post(`/documents/${d.id}/versions`).set(as('aud')).attach('file', policyDocx('ilk'), 'surum.docx').expect(409);
        const v2 = (await http().post(`/documents/${d.id}/versions`).set(as('aud')).field('changeNote', 'Kapsam genişletildi').attach('file', policyDocx('Yüklenici firmalar da kriptografik anahtar yönetimine uyar.'), 'surum-v2.docx').expect(201)).body;
        expect(v2).toMatchObject({ status: 'DRAFT' });
        expect(v2.currentVersion).toMatchObject({ versionNo: 2, scanStatus: 'PENDING', changeNote: 'Kapsam genişletildi' });
        expect(v2.versions.map((v: any) => v.versionNo)).toEqual([2, 1]);
        await jobs.drain();
        // Türkçe kök: "anahtarları" araması "anahtar" içeren güncel sürümü bulur; eski sürüm içeriği aramada değil
        const hit = (await http().get('/documents?q=anahtarları').set(as('aud')).expect(200)).body;
        expect(hit.data.map((x: any) => x.id)).toContain(d.id);
        // kapsam dışı kullanıcı içerik aramasıyla taslağı bulamaz
        const miss = (await http().get('/documents?q=kriptografik').set(as('aud2')).expect(200)).body;
        expect(miss.data.map((x: any) => x.id)).not.toContain(d.id);
        // aynı içeriği başka dokümana yükleyince görünür mükerrer uyarısı
        const dup = (await upload('aud', policyDocx('ilk'), 'kopya.docx', { title: 'Kopya politika' }).expect(201)).body;
        expect(dup.duplicates).toEqual([{ id: d.id, code: d.code, title: 'Sürümlü politika' }]);
    });

    it('silme: gerekçe zorunlu, yayımlanmış silinemez; silinen listeden ve detaydan düşer, kayıt korunur', async () => {
        const d = (await upload('mgr', policyDocx('sil'), 'sil.docx', { title: 'Silinecek doküman' }).expect(201)).body;
        await http().delete(`/documents/${d.id}`).set(as('aud')).send({ reason: 'Mükerrer kayıt' }).expect(403); // document:delete yok
        await http().delete(`/documents/${d.id}`).set(as('mgr')).send({}).expect(400);
        await prisma.document.update({ where: { id: d.id }, data: { status: 'PUBLISHED' } });
        await http().delete(`/documents/${d.id}`).set(as('mgr')).send({ reason: 'Mükerrer kayıt' }).expect(400);
        await prisma.document.update({ where: { id: d.id }, data: { status: 'DRAFT' } });
        await http().delete(`/documents/${d.id}`).set(as('mgr')).send({ reason: 'Mükerrer kayıt' }).expect(200);
        await http().get(`/documents/${d.id}`).set(as('mgr')).expect(404);
        expect((await http().get('/documents?pageSize=100').set(as('mgr')).expect(200)).body.data.map((x: any) => x.id)).not.toContain(d.id);
        expect(await prisma.document.count({ where: { id: d.id } })).toBe(1);
        expect(await prisma.auditLog.count({ where: { entityId: d.id, action: 'DOCUMENT_DELETE' } })).toBe(1);
    });

    it('PDF metin katmanı yoksa çıkarma "metin bulunamadı" olarak işaretlenir (başarı gibi gösterilmez)', async () => {
        const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF');
        const d = (await upload('aud', pdf, 'taranmis.pdf', { title: 'Taranmış PDF' }).expect(201)).body;
        await jobs.drain();
        const v = await prisma.documentVersion.findUniqueOrThrow({ where: { id: d.currentVersion.id } });
        expect(v.scanStatus).toBe('CLEAN');
        expect(v.extractStatus).toBe('FAILED');
        expect(v.extractError).toMatch(/metin bulunamadı|Metin çıkarılamadı/);
    });

    it('kullanıcı devri: doküman sahipliği açık iş olarak listelenir ve devralana geçer; yükleme geçmişi kişide kalır', async () => {
        const d = (await upload('aud2', policyDocx('devir'), 'devir.docx', { title: 'Devredilecek doküman' }).expect(201)).body;
        const pv = (await http().post(`/admin/users/${id.aud2}/offboard-preview`).set(as('admin')).send({ targetUserId: id.aud }).expect(201)).body;
        expect(pv.categories.find((c: any) => c.key === 'DOCUMENT_OWNER')).toMatchObject({ label: 'Doküman sahipliği', targetUserId: id.aud });
        expect(pv.canHardDelete).toBe(false);
        await http().post(`/admin/users/${id.aud2}/offboard`).set(as('admin')).send({ targetUserId: id.aud }).expect(201);
        const after = await prisma.document.findUniqueOrThrow({ where: { id: d.id }, include: { currentVersion: true } });
        expect(after.ownerId).toBe(id.aud);
        expect(after.createdById).toBe(id.aud2);
        expect(after.currentVersion?.uploadedById).toBe(id.aud2);
    });

    it('atomiklik: denetim/ana kayıt yazılamazsa doküman oluşmaz ve karantina dosyası silinir', async () => {
        const svc = app.get(DocumentsService);
        const countFiles = (dir: string): number => existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).length : 0;
        const before = await prisma.document.count();
        const filesBefore = await prisma.documentVersion.count();
        const diskBefore = countFiles(join(storageDir, 'quarantine'));
        const jobsBefore = await prisma.docJob.count();
        await expect(svc.create({ id: 'olmayan-kullanici', permissions: ['document:*'] }, { title: 'Atomik doküman' } as never, { originalname: 'a.txt', buffer: Buffer.from('MADDE 1 - atomik'), size: 16 })).rejects.toBeDefined();
        expect(await prisma.document.count()).toBe(before);
        expect(await prisma.documentVersion.count()).toBe(filesBefore);
        expect(countFiles(join(storageDir, 'quarantine'))).toBe(diskBefore);
        expect(await prisma.docJob.count()).toBe(jobsBefore);
    });
});
