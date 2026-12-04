import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, createTestControl, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * Regresyon (2026-12-04): kontrol detayından elle oluşturulan test `year` alanı boş kaydediliyordu;
 * Kontrol Testi ekranı varsayılan olarak yıl süzgeciyle (?year=) açıldığından bu testler hiç görünmüyordu.
 */
describe('E2E — elle oluşturulan kontrol testi yıl görünümünde listelenir', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let token: string;
    let adminId: string;
    const http = () => request(app.getHttpServer());
    const auth = () => ({ Authorization: `Bearer ${token}` });

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        adminId = (await createTestUser(prisma, roles.SYSTEM_ADMIN, { email: 'cty-admin@e2e.local' })).id;
        token = (await http().post('/auth/login').send({ email: 'cty-admin@e2e.local', password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
    });
    afterAll(async () => { await app.close(); });

    it('yıl planlanan tarihten doldurulur; test yıl ve ay süzgeçli listede görünür, başka yılda görünmez', async () => {
        const control = await createTestControl(prisma, { ownerId: adminId });
        const created = (await http().post(`/controls/${control.id}/tests`).set(auth())
            .send({ plannedDate: '2027-03-15', summary: 'Plansız erişim testi' }).expect(201)).body;
        expect(created.year).toBe(2027);

        const listed = (await http().get('/controls/tests').query({ year: 2027 }).set(auth()).expect(200)).body;
        expect(listed.data.map((t: { id: string }) => t.id)).toContain(created.id);
        const byMonth = (await http().get('/controls/tests').query({ year: 2027, month: 3 }).set(auth()).expect(200)).body;
        expect(byMonth.data.map((t: { id: string }) => t.id)).toContain(created.id);
        const otherYear = (await http().get('/controls/tests').query({ year: 2026 }).set(auth()).expect(200)).body;
        expect(otherYear.data.map((t: { id: string }) => t.id)).not.toContain(created.id);
    });
});
