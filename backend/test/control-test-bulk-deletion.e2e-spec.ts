import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, createTestControlTest, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * Kontrol testi toplu silme (kullanıcı kararı 2026-12-04: "seçilileri / tümünü sil", toplu talep + toplu onay):
 * - Tek gerekçeyle seçili testler için talep açılır; silinmiş/zaten talepli testler atlanır, kayıt başına denetim izi.
 * - Toplu kararı yalnız yönetici verir; kendi talepleri atlanır (görev ayrılığı). Onay → IPTAL + silindi; ret gerekçe ister.
 */
describe('E2E — kontrol testi toplu silme', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    let controlId: string;
    const bulkReq = (who: string, ids: string[], reason = 'Plan yeniden kurulacak') =>
        http().post('/deletion-requests/bulk/control-tests').set(as(who)).send({ ids, reason });
    const decide = (who: string, ids: string[], approve: boolean, reason?: string) =>
        http().post('/deletion-requests/bulk/control-tests/decide').set(as(who)).send({ ids, approve, ...(reason ? { reason } : {}) });
    const makeTests = async (count: number, status = 'BEKLIYOR') =>
        Promise.all(Array.from({ length: count }, () => createTestControlTest(prisma, { controlId, status }))).then(rows => rows.map(r => r.id));

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        for (const [key, role] of [['manager', 'RISK_CONTROL_MANAGER'], ['manager2', 'RISK_CONTROL_MANAGER'], ['auditor', 'AUDITOR'], ['auditee', 'AUDITEE']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `tb-${key}@e2e.local`, firstName: key, lastName: 'Toplu' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `tb-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
        controlId = (await http().post('/controls').set(as('manager')).send({ controlId: 'BTK-8901', name: 'Toplu silme kontrolü', description: 'Tanım', frequency: 'MONTHLY' }).expect(201)).body.id;
    });
    afterAll(async () => { await app.close(); });

    it('toplu talep: yetkisiz rol reddedilir, gerekçe zorunlu; talepli/silinmiş testler atlanır, kayıt başına denetim izi yazılır', async () => {
        const ids = await makeTests(4);
        await bulkReq('auditee', ids).expect(403);
        await bulkReq('auditor', ids, '').expect(400);
        await http().post('/deletion-requests/bulk/control-tests').set(as('auditor')).send({ ids: [], reason: 'x' }).expect(400);

        // Biri önceden talepli, biri silinmiş.
        await http().post('/deletion-requests').set(as('auditor')).send({ entityType: 'CONTROL_TEST', entityId: ids[0], reason: 'tekil' }).expect(201);
        await prisma.controlTest.update({ where: { id: ids[1] }, data: { deletedAt: new Date() } });

        const r = (await bulkReq('auditor', ids).expect(201)).body;
        expect(r).toMatchObject({ requested: 2, skipped: 2 });
        const rows = await prisma.controlTest.findMany({ where: { id: { in: ids.slice(2) } } });
        expect(rows.every(t => t.deletionRequestedById === id.auditor && t.deletionReason === 'Plan yeniden kurulacak' && t.deletedAt === null)).toBe(true);
        expect(await prisma.auditLog.count({ where: { action: 'DELETE_REQUEST', entityId: { in: ids.slice(2) } } })).toBe(2);
        // Hepsi zaten talepli/silinmiş → 409
        await bulkReq('auditor', ids).expect(409);

        // Talepler kutuda görünür
        const box = (await http().get('/deletion-requests').set(as('manager')).expect(200)).body as any[];
        expect(box.filter(x => x.type === 'CONTROL_TEST' && ids.includes(x.id))).toHaveLength(3);
    });

    it('toplu onay: yalnız yönetici; kendi talepleri atlanır; onaylananlar IPTAL + silindi olur, denetim izi yazılır', async () => {
        const fromAuditor = await makeTests(3, 'BEKLIYOR');
        const fromManager = await makeTests(2, 'DEVAM_EDIYOR');
        await bulkReq('auditor', fromAuditor).expect(201);
        await bulkReq('manager', fromManager).expect(201);
        const all = [...fromAuditor, ...fromManager];

        await decide('auditor', all, true).expect(403);
        // manager kendi taleplerine karar veremez → yalnız denetçinin 3 talebi silinir.
        const r = (await decide('manager', all, true).expect(201)).body;
        expect(r).toMatchObject({ deleted: 3, skippedOwn: 2 });
        for (const t of await prisma.controlTest.findMany({ where: { id: { in: fromAuditor } } })) {
            expect(t.status).toBe('IPTAL');
            expect(t.deletedAt).not.toBeNull();
            expect(t.deletionDecidedById).toBe(id.manager);
        }
        expect((await prisma.controlTest.findMany({ where: { id: { in: fromManager } } })).every(t => t.deletedAt === null && t.deletionRequestedAt)).toBe(true);
        expect(await prisma.auditLog.count({ where: { action: 'DELETE_APPROVE', entityId: { in: fromAuditor } } })).toBe(3);

        // Yalnız kendi talepleri seçiliyse 409.
        await decide('manager', fromManager, true).expect(409);
        // Başka yönetici onaylar.
        expect((await decide('manager2', fromManager, true).expect(201)).body).toMatchObject({ deleted: 2, skippedOwn: 0 });
        // Silinen testler listeden düşer.
        const list = (await http().get(`/controls/tests?limit=200`).set(as('manager')).expect(200)).body;
        const listed = (list.data ?? list) as any[];
        expect(listed.some(t => all.includes(t.id))).toBe(false);
    });

    it('toplu ret: gerekçe zorunlu; talepler kapanır, testler mevcut haliyle kalır ve yeniden talep açılabilir', async () => {
        const ids = await makeTests(2);
        await bulkReq('auditor', ids).expect(201);
        await decide('manager', ids, false).expect(400);
        expect((await decide('manager', ids, false, 'Testler 2027 planında kullanılacak').expect(201)).body).toMatchObject({ rejected: 2 });
        const rows = await prisma.controlTest.findMany({ where: { id: { in: ids } } });
        expect(rows.every(t => t.deletedAt === null && t.deletionRequestedAt === null && t.deletionRejectionReason === 'Testler 2027 planında kullanılacak' && t.status === 'BEKLIYOR')).toBe(true);
        expect(await prisma.auditLog.count({ where: { action: 'DELETE_REJECT', entityId: { in: ids } } })).toBe(2);
        await bulkReq('auditor', ids).expect(201);
    });
});
