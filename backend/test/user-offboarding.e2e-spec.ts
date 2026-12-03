import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma';
import { createTestApp } from './helpers/test-app';
import { createTestControl, createTestControlTest, createTestUser, E2E_TEST_PASSWORD, resetDatabase } from './helpers/fixtures';

/**
 * Kullanıcı ayrılışı: açık işleri devret + pasifleştir; kalıcı silme yalnız geçmişsiz kullanıcıya.
 * Ayrıca: risk simülasyonu izni verilen role risk:view otomatik eklenir (menü tutarlılığı).
 */
describe('Kullanıcı devret ve pasifleştir (e2e)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const ids: Record<string, string> = {};
    let adminTok = '';
    const http = () => request(app.getHttpServer());
    const asAdmin = () => ({ Authorization: `Bearer ${adminTok}` });

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const admin = await prisma.role.create({ data: { name: 'SYSTEM_ADMIN', permissions: ['*'] } });
        const mgr = await prisma.role.create({ data: { name: 'RISK_CONTROL_MANAGER', permissions: ['control:*', 'action:*', 'risk:*'] } });
        const aud = await prisma.role.create({ data: { name: 'AUDITOR', permissions: ['control:test', 'finding:view'] } });
        ids.analystRole = (await prisma.role.create({ data: { name: 'RISK_ANALYST', permissions: ['dashboard:view'] } })).id;
        ids.admin = (await createTestUser(prisma, admin.id, { email: 'off-admin@e2e.local' })).id;
        ids.mgr = (await createTestUser(prisma, mgr.id, { email: 'off-mgr@e2e.local', firstName: 'Yeni', lastName: 'Sahip' })).id;
        ids.leaver = (await createTestUser(prisma, aud.id, { email: 'off-leaver@e2e.local' })).id;
        ids.other = (await createTestUser(prisma, aud.id, { email: 'off-other@e2e.local' })).id;
        ids.fresh = (await createTestUser(prisma, aud.id, { email: 'off-fresh@e2e.local' })).id;
        adminTok = (await http().post('/auth/login').send({ email: 'off-admin@e2e.local', password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;

        // Ayrılan kişinin işleri: kontrol sahipliği, açık + onaylanmış test, açık + kapalı aksiyon.
        const control = await createTestControl(prisma, { ownerId: ids.leaver });
        ids.control = control.id;
        ids.openTest = (await createTestControlTest(prisma, { controlId: control.id, assigneeId: ids.leaver, secondControllerId: ids.other })).id;
        ids.doneTest = (await createTestControlTest(prisma, { controlId: control.id, assigneeId: ids.leaver, status: 'ONAYLANDI' })).id;
        // Görev ayrılığı çakışması için: ayrılan 2. kontrolcü, mgr 1. kontrolcü.
        ids.conflictTest = (await createTestControlTest(prisma, { controlId: control.id, assigneeId: ids.mgr, secondControllerId: ids.leaver })).id;
        const finding = await prisma.finding.create({ data: { findingId: 'OFF-1', description: 'd', impact: 'e', severity: 'HIGH', controlId: control.id } as any });
        const due = new Date(Date.now() + 86400000);
        ids.openAction = (await prisma.action.create({ data: { actionId: 'OFF-A-1', description: 'açık', findingId: finding.id, ownerId: ids.leaver, dueDate: due } })).id;
        ids.closedAction = (await prisma.action.create({ data: { actionId: 'OFF-A-2', description: 'kapalı', findingId: finding.id, ownerId: ids.leaver, dueDate: due, status: 'KAPATILDI' } })).id;
    });

    afterAll(async () => { await app.close(); });

    it('önizleme açık işleri kategori bazında sayar; kapalı işler dahil değil', async () => {
        const res = await http().post(`/admin/users/${ids.leaver}/offboard-preview`).set(asAdmin()).send({}).expect(201);
        const byKey = Object.fromEntries(res.body.categories.map((c: any) => [c.key, c.count]));
        expect(byKey).toMatchObject({ ACTION_OWNER: 1, CONTROL_OWNER: 1, CONTROL_TEST_ASSIGNEE: 1, CONTROL_TEST_SECOND_CONTROLLER: 1 });
        expect(res.body.canHardDelete).toBe(false);
    });

    it('görev ayrılığı: devralan aynı kayıtta karşı kontrolcüyse devir reddedilir, hiçbir şey değişmez', async () => {
        const pv = await http().post(`/admin/users/${ids.leaver}/offboard-preview`).set(asAdmin()).send({ targetUserId: ids.mgr }).expect(201);
        const cat = pv.body.categories.find((c: any) => c.key === 'CONTROL_TEST_SECOND_CONTROLLER');
        expect(cat.conflicts).toBe(1);
        // Çakışan kayıt tek tek listelenir (kod + kayıt bazlı seçim anahtarı).
        expect(cat.conflictRecords).toEqual([expect.objectContaining({ id: ids.conflictTest, key: `CONTROL_TEST_SECOND_CONTROLLER:${ids.conflictTest}`, conflict: true, overrideUserId: null })]);
        expect(cat.conflictRecords[0].label).toMatch(/^2026\.KBT-E2E/);
        // Kayıt bazlı başka kişi seçilince çakışma çözülür.
        const pv2 = await http().post(`/admin/users/${ids.leaver}/offboard-preview`).set(asAdmin())
            .send({ targetUserId: ids.mgr, recordOverrides: { [`CONTROL_TEST_SECOND_CONTROLLER:${ids.conflictTest}`]: ids.other } }).expect(201);
        const cat2 = pv2.body.categories.find((c: any) => c.key === 'CONTROL_TEST_SECOND_CONTROLLER');
        expect(cat2).toMatchObject({ conflicts: 0 });
        expect(cat2.conflictRecords[0]).toMatchObject({ conflict: false, overrideUserId: ids.other });
        await http().post(`/admin/users/${ids.leaver}/offboard`).set(asAdmin()).send({ targetUserId: ids.mgr }).expect(409);
        expect((await prisma.action.findUniqueOrThrow({ where: { id: ids.openAction } })).ownerId).toBe(ids.leaver);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.leaver } })).isActive).toBe(true);
    });

    it('geçersiz/pasif devralan ve bilinmeyen kategori reddedilir; kendini devredemez', async () => {
        await http().post(`/admin/users/${ids.leaver}/offboard`).set(asAdmin()).send({ targetUserId: 'yok' }).expect(400);
        await http().post(`/admin/users/${ids.leaver}/offboard`).set(asAdmin()).send({ targetUserId: ids.mgr, overrides: { UYDURMA: ids.other } }).expect(400);
        await http().post(`/admin/users/${ids.leaver}/offboard`).set(asAdmin()).send({ targetUserId: ids.mgr, recordOverrides: { 'UYDURMA:x': ids.other } }).expect(400);
        await http().post(`/admin/users/${ids.leaver}/offboard`).set(asAdmin()).send({ targetUserId: ids.mgr, mode: 'YOK_ET' }).expect(400);
        await http().post(`/admin/users/${ids.leaver}/offboard`).set(asAdmin()).send({ targetUserId: ids.leaver }).expect(400);
        await http().post(`/admin/users/${ids.admin}/offboard`).set(asAdmin()).send({ targetUserId: ids.mgr }).expect(400);
    });

    it('devret + pasifleştir: açık işler devralana geçer, kapalı işler ve geçmiş olduğu gibi kalır, denetim izi yazılır', async () => {
        const res = await http().post(`/admin/users/${ids.leaver}/offboard`).set(asAdmin())
            .send({ targetUserId: ids.mgr, recordOverrides: { [`CONTROL_TEST_SECOND_CONTROLLER:${ids.conflictTest}`]: ids.other }, reason: 'İşten ayrıldı' }).expect(201);
        expect(res.body.deactivated).toBe(true);
        expect((await prisma.action.findUniqueOrThrow({ where: { id: ids.openAction } })).ownerId).toBe(ids.mgr);
        expect((await prisma.action.findUniqueOrThrow({ where: { id: ids.closedAction } })).ownerId).toBe(ids.leaver);
        expect((await prisma.control.findUniqueOrThrow({ where: { id: ids.control } })).ownerId).toBe(ids.mgr);
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: ids.openTest } })).assigneeId).toBe(ids.mgr);
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: ids.doneTest } })).assigneeId).toBe(ids.leaver);
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: ids.conflictTest } })).secondControllerId).toBe(ids.other);
        const leaver = await prisma.user.findUniqueOrThrow({ where: { id: ids.leaver } });
        expect(leaver.isActive).toBe(false);
        expect(await prisma.refreshToken.count({ where: { userId: ids.leaver } })).toBe(0);
        expect(await prisma.auditLog.count({ where: { action: 'USER_OFFBOARD', entityId: ids.leaver } })).toBe(1);
        expect(await prisma.auditLog.count({ where: { action: 'OWNERSHIP_REASSIGN', entityId: ids.openAction } })).toBe(1);
    });

    it('silme: geçmişi olan kullanıcı "silindi" işaretlenir — listeden çıkar, e-postası boşalır, adı geçmişte kalır', async () => {
        await http().delete(`/admin/users/${ids.leaver}`).set(asAdmin()).expect(200);
        const u = await prisma.user.findUniqueOrThrow({ where: { id: ids.leaver } });
        expect(u.deletedAt).not.toBeNull();
        expect(u.email).toBe(`silinmis+${ids.leaver}@silinmis.invalid`);
        expect(u.firstName).toBe('E2E'); // ad geçmiş kayıtlar için korunur
        const list = await http().get('/admin/users').set(asAdmin()).expect(200);
        expect(list.body.map((x: any) => x.id)).not.toContain(ids.leaver);
        const del = await prisma.auditLog.findFirstOrThrow({ where: { action: 'USER_DELETE', entityId: ids.leaver } });
        expect(del.oldValue).toMatchObject({ email: 'off-leaver@e2e.local' });
        expect(del.newValue).toMatchObject({ hard: false });
        // Eski e-posta giriş yapamaz; yeni kullanıcıya açılır.
        await http().post('/auth/login').send({ email: 'off-leaver@e2e.local', password: E2E_TEST_PASSWORD }).expect(401);
        await http().post(`/admin/users/${ids.leaver}/offboard-preview`).set(asAdmin()).send({}).expect(404);
    });

    it('Devret ve Sil: tek işlemde açık işler devredilir ve kullanıcı silinir', async () => {
        // mgr bu testlerde 1. kontrolcü → görev ayrılığı; 2. kontrolcülük admin'e devredilir.
        await http().post(`/admin/users/${ids.other}/offboard`).set(asAdmin()).send({ targetUserId: ids.mgr, mode: 'DELETE' }).expect(409);
        const res = await http().post(`/admin/users/${ids.other}/offboard`).set(asAdmin()).send({ targetUserId: ids.admin, mode: 'DELETE' }).expect(201);
        expect(res.body).toMatchObject({ deactivated: true, deleted: true, hardDeleted: false });
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: ids.openTest } })).secondControllerId).toBe(ids.admin);
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: ids.conflictTest } })).secondControllerId).toBe(ids.admin);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.other } })).deletedAt).not.toBeNull();
    });

    it('geçmişsiz kullanıcı tamamen silinir; açık işi olan kullanıcı silinmez', async () => {
        await http().delete(`/admin/users/${ids.mgr}`).set(asAdmin()).expect(409); // devraldığı açık işler var
        const r = await http().delete(`/admin/users/${ids.fresh}`).set(asAdmin()).expect(200);
        expect(r.body).toMatchObject({ deleted: true, hardDeleted: true });
        expect(await prisma.user.findUnique({ where: { id: ids.fresh } })).toBeNull();
        expect(await prisma.auditLog.count({ where: { action: 'USER_DELETE', entityId: ids.fresh } })).toBe(1);
    });

    it('rol kaydı: simülasyon izni verilince risk:view otomatik eklenir', async () => {
        const res = await http().put(`/admin/roles/${ids.analystRole}`).set(asAdmin())
            .send({ permissions: ['dashboard:view', 'risk:sim:view', 'risk:sim:transfer'] }).expect(200);
        expect(res.body.permissions).toEqual(expect.arrayContaining(['risk:view', 'risk:sim:transfer']));
        expect(res.body.autoAdded).toEqual(['risk:view']);
    });
});
