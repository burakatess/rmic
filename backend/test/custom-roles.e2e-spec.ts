import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma';
import { createTestApp } from './helpers/test-app';
import { createTestUser, E2E_TEST_PASSWORD, resetDatabase } from './helpers/fixtures';

/**
 * Özel roller: yerleşik bir temel role dayanır; rol adına bakan kurallarda (@Roles, onaycı listeleri)
 * temel rol gibi davranır. Yalnız özel roller silinir; kullanıcısı olan rol silinmez.
 */
describe('Özel roller (e2e)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const ids: Record<string, string> = {};
    let adminTok = '';
    const http = () => request(app.getHttpServer());
    const asAdmin = () => ({ Authorization: `Bearer ${adminTok}` });
    const login = async (email: string) =>
        (await http().post('/auth/login').send({ email, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken as string;

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const mk = (name: string, permissions: string[]) => prisma.role.create({ data: { name, permissions, isSystem: true } });
        ids.adminRole = (await mk('SYSTEM_ADMIN', ['*'])).id;
        await mk('RISK_CONTROL_MANAGER', ['action:*', 'control:*']);
        ids.auditorRole = (await mk('AUDITOR', ['finding:view', 'control:view', 'control:test'])).id;
        await mk('AUDITEE', ['finding:view']);
        await mk('RISK_ANALYST', ['risk:view']);
        ids.admin = (await createTestUser(prisma, ids.adminRole, { email: 'cr-admin@e2e.local' })).id;
        adminTok = await login('cr-admin@e2e.local');
    });

    afterAll(async () => { await app.close(); });

    it('özel rol oluşturulur: kod üretilir, temel rol saklanır, bağımlı izin eklenir, denetim kaydı yazılır', async () => {
        const res = await http().post('/admin/roles').set(asAdmin())
            .send({ label: 'BT Denetçisi', baseRole: 'AUDITOR', permissions: ['finding:view', 'risk:sim:view'] }).expect(201);
        expect(res.body).toMatchObject({ name: 'OZEL_BT_DENETCISI', description: 'BT Denetçisi', baseRole: 'AUDITOR', isSystem: false });
        expect(res.body.autoAdded).toEqual(['risk:view']);
        ids.btRole = res.body.id;
        expect(await prisma.auditLog.count({ where: { action: 'ROLE_CREATE', entityId: ids.btRole } })).toBe(1);
    });

    it('geçersiz istekler reddedilir: aynı ad, SYSTEM_ADMIN tabanı, tam yetki, eski name alanı', async () => {
        await http().post('/admin/roles').set(asAdmin()).send({ label: 'bt denetçisi', baseRole: 'AUDITOR', permissions: [] }).expect(409);
        await http().post('/admin/roles').set(asAdmin()).send({ label: 'Süper', baseRole: 'SYSTEM_ADMIN', permissions: [] }).expect(400);
        await http().post('/admin/roles').set(asAdmin()).send({ label: 'Süper', baseRole: 'AUDITOR', permissions: ['*'] }).expect(400);
        await http().post('/admin/roles').set(asAdmin()).send({ name: 'HACK', label: 'X', baseRole: 'AUDITOR', permissions: [] }).expect(400);
    });

    it('özel rol kullanıcısı rol adına bakan uçlarda temel rolü gibi davranır', async () => {
        await createTestUser(prisma, ids.btRole, { email: 'cr-bt@e2e.local' });
        const tok = await login('cr-bt@e2e.local');
        // @Roles('SYSTEM_ADMIN', 'RISK_CONTROL_MANAGER', 'AUDITOR') — denetçi tabanlı özel rol erişir.
        await http().get('/admin/users/options').set({ Authorization: `Bearer ${tok}` }).expect(200);
        const auditee = await http().post('/admin/roles').set(asAdmin()).send({ label: 'Birim Sorumlusu', baseRole: 'AUDITEE', permissions: ['finding:view'] }).expect(201);
        await createTestUser(prisma, auditee.body.id, { email: 'cr-unit@e2e.local' });
        const unitTok = await login('cr-unit@e2e.local');
        await http().get('/admin/users/options').set({ Authorization: `Bearer ${unitTok}` }).expect(403);
        ids.unitRole = auditee.body.id;
    });

    it('yönetici tabanlı özel rol onaycı listelerine girer', async () => {
        const mgr = await http().post('/admin/roles').set(asAdmin()).send({ label: 'Bölge Yöneticisi', baseRole: 'RISK_CONTROL_MANAGER', permissions: ['action:*'] }).expect(201);
        const u = await createTestUser(prisma, mgr.body.id, { email: 'cr-mgr@e2e.local' });
        const res = await http().get('/admin/users/options?approver=true').set(asAdmin()).expect(200);
        expect(res.body.data.map((x: any) => x.id)).toContain(u.id);
    });

    it('silme: yerleşik rol ve kullanıcısı olan rol silinmez; boş özel rol silinir', async () => {
        await http().delete(`/admin/roles/${ids.auditorRole}`).set(asAdmin()).expect(400);
        await http().delete(`/admin/roles/${ids.adminRole}`).set(asAdmin()).expect(400);
        await http().delete(`/admin/roles/${ids.btRole}`).set(asAdmin()).expect(409);
        const empty = await http().post('/admin/roles').set(asAdmin()).send({ label: 'Geçici', baseRole: 'RISK_ANALYST', permissions: ['risk:view'] }).expect(201);
        await http().delete(`/admin/roles/${empty.body.id}`).set(asAdmin()).expect(200);
        expect(await prisma.role.findUnique({ where: { id: empty.body.id } })).toBeNull();
        expect(await prisma.auditLog.count({ where: { action: 'ROLE_DELETE', entityId: empty.body.id } })).toBe(1);
    });

    it('güncelleme: özel rol yeniden adlandırılır; yerleşik rol adı ve SYSTEM_ADMIN izinleri değiştirilemez', async () => {
        const r = await http().put(`/admin/roles/${ids.btRole}`).set(asAdmin()).send({ label: 'BT Denetim Uzmanı' }).expect(200);
        expect(r.body.description).toBe('BT Denetim Uzmanı');
        await http().put(`/admin/roles/${ids.auditorRole}`).set(asAdmin()).send({ label: 'Yeni ad' }).expect(400);
        await http().put(`/admin/roles/${ids.adminRole}`).set(asAdmin()).send({ permissions: ['finding:view'] }).expect(400);
        await http().put(`/admin/roles/${ids.auditorRole}`).set(asAdmin()).send({ permissions: ['*'] }).expect(400);
    });
});
