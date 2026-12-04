import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * Kontrol Yönetimi QA turu ve kullanıcı kararları (2026-12):
 * 1) Tanımı ve adı boş kontrol kaydedilmez.
 * 2) Kontrol kodu biçimi (BTK.0001) backend'de de denetlenir — oluşturma ve kod değişikliğinde.
 * 3) Kontrol düzeyinde geçerlilik başlangıcı/bitişi yoktur: kontrol silinene kadar envanterde kalır,
 *    hangi yıl uygulanacağı Yıllık Plan'da belirlenir.
 * 4) İç kontrol rollerindeki kişiler (test yürütme / onay izni) kontrolün direktörlüğüne üye olmasalar da
 *    kontrolcü seçilebilir ve atandıkları testi görüntüleyebilir.
 */
describe('E2E — Kontrol Yönetimi QA düzeltmeleri ve kararları (2026-12)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        for (const [key, role] of [['mgr', 'RISK_CONTROL_MANAGER'], ['mgr2', 'RISK_CONTROL_MANAGER'], ['tester', 'AUDITOR'], ['viewer', 'VIEWER']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `kqa-${key}@e2e.local`, firstName: key, lastName: 'Kqa' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `kqa-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => { await app.close(); });

    it('tanımı ve adı boş kontrol kaydedilmez (400); tanım verilirse kaydedilir', async () => {
        const r = await http().post('/controls').set(as('mgr')).send({ frequency: 'MONTHLY' }).expect(400);
        expect(JSON.stringify(r.body)).toContain('Kontrol tanımı zorunludur');
        await http().post('/controls').set(as('mgr')).send({ description: '   ', frequency: 'MONTHLY' }).expect(400);
        await http().post('/controls').set(as('mgr')).send({ description: 'QA tanımlı kontrol', frequency: 'MONTHLY' }).expect(201);
    });

    it('kontrol kodu biçimi backend\'de denetlenir: oluşturma ve kod değişikliği; eski biçimli kayıt kodu değişmedikçe düzenlenebilir', async () => {
        for (const bad of ['XYZ-1', 'BTK-12', 'btk-0001', 'BTK.0001', '2026-BTK-0001']) {
            const r = await http().post('/controls').set(as('mgr')).send({ controlId: bad, description: 'QA kod biçimi', frequency: 'MONTHLY' }).expect(400);
            expect(JSON.stringify(r.body)).toContain('BTK-0001 biçiminde');
        }
        const ok = (await http().post('/controls').set(as('mgr')).send({ controlId: 'BTK-7701', description: 'QA biçimli kod', frequency: 'MONTHLY' }).expect(201)).body;
        await http().put(`/controls/${ok.id}`).set(as('mgr')).send({ controlId: 'XYZ-2' }).expect(400);
        const other = (await http().post('/controls').set(as('mgr')).send({ controlId: 'BTK-7702', description: 'QA ikinci', frequency: 'MONTHLY' }).expect(201)).body;
        await http().put(`/controls/${ok.id}`).set(as('mgr')).send({ controlId: 'BTK-7702' }).expect(400);
        await http().put(`/controls/${ok.id}`).set(as('mgr')).send({ controlId: 'BTK-7703' }).expect(400);
        // Eski biçimli kayıt (ör. K-2026-0010): kodu değişmedikçe diğer alanları düzenlenebilir.
        await prisma.control.update({ where: { id: other.id }, data: { controlId: 'K-2026-0010' } });
        await http().put(`/controls/${other.id}`).set(as('mgr')).send({ controlId: 'K-2026-0010', description: 'Eski kodlu kontrol güncellendi' }).expect(200);
    });

    it('kontrolde geçerlilik başlangıcı/bitişi yok: form ve pasifleştirmede reddedilir; aktif/pasif geçişi tarih taşımaz', async () => {
        await http().post('/controls').set(as('mgr')).send({ description: 'QA geçerlilik', frequency: 'MONTHLY', validFrom: '2027-01-01' }).expect(400);
        const c = (await http().post('/controls').set(as('mgr')).send({ description: 'QA geçerlilik yok', frequency: 'SEMI_ANNUAL' }).expect(201)).body;
        await http().put(`/controls/${c.id}`).set(as('mgr')).send({ validTo: '2027-06-30' }).expect(400);
        await http().patch(`/controls/${c.id}/passivate`).set(as('mgr')).send({ validTo: '2027-06-30', reason: 'x' }).expect(400);
        await http().patch(`/controls/${c.id}/passivate`).set(as('mgr')).send({ reason: 'Geçici' }).expect(200);
        await http().patch(`/controls/${c.id}/activate`).set(as('mgr')).send({}).expect(200);
        expect(await prisma.control.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ status: 'ACTIVE', validFrom: null, validTo: null });
    });

    it('iç kontrol rolündeki kişi direktörlük üyeliği olmadan kontrolcü seçilir ve atandığı testi görür; izinsiz rol seçilemez', async () => {
        const dir = await prisma.directorate.create({ data: { name: 'QA Başka Direktörlük', code: 'QA-DIR' } });
        const c = (await http().post('/controls').set(as('mgr')).send({ controlId: 'BTK-7710', description: 'QA başka birim kontrolü', frequency: 'ANNUAL', directorateId: dir.id }).expect(201)).body;
        const year = 2034;
        const assignees = (await http().get(`/controls/annual-plan/${year}/eligible-controllers?role=assignee&controlId=${c.id}`).set(as('mgr')).expect(200)).body.data.map((u: any) => u.id);
        expect(assignees).toEqual(expect.arrayContaining([id.tester]));
        expect(assignees).not.toContain(id.viewer);
        const ws = (await http().get(`/controls/annual-plan/${year}/workspace?scope=ORG&pageSize=1`).set(as('mgr')).expect(200)).body;
        await http().post(`/controls/annual-plan/${year}/draft/items?scope=ORG`).set(as('mgr')).send({
            expectedRevision: ws.draftRevision, items: [{ controlId: c.id, inScope: true, frequency: 'ANNUAL', referenceMonth: 12, assigneeId: id.viewer, secondControllerId: id.mgr2 }],
        }).expect(400);
        const ws2 = (await http().get(`/controls/annual-plan/${year}/workspace?scope=ORG&pageSize=1`).set(as('mgr')).expect(200)).body;
        await http().post(`/controls/annual-plan/${year}/draft/items?scope=ORG`).set(as('mgr')).send({
            expectedRevision: ws2.draftRevision, items: [{ controlId: c.id, inScope: true, frequency: 'ANNUAL', referenceMonth: 12, assigneeId: id.tester, secondControllerId: id.mgr2 }],
        }).expect(201);
        let w = (await http().get(`/controls/annual-plan/${year}/workspace?scope=ORG&pageSize=1`).set(as('mgr')).expect(200)).body;
        await http().post(`/controls/annual-plan/${year}/submit`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(201);
        w = (await http().get(`/controls/annual-plan/${year}/workspace?scope=ORG&pageSize=1`).set(as('mgr')).expect(200)).body;
        await http().post(`/controls/annual-plan/${year}/approve`).set(as('mgr2')).send({ expectedRevision: w.draftRevision }).expect(201);
        w = (await http().get(`/controls/annual-plan/${year}/workspace?scope=ORG&pageSize=1`).set(as('mgr')).expect(200)).body;
        expect((await http().post(`/controls/annual-plan/${year}/apply`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(201)).body.applied).toBe(true);
        const test = await prisma.controlTest.findFirstOrThrow({ where: { controlId: c.id, year } });
        expect(test.assigneeId).toBe(id.tester);
        await http().get(`/controls/tests/${test.id}`).set(as('tester')).expect(200);
        await http().patch(`/controls/tests/${test.id}/start`).set(as('tester')).send({}).expect(200);
    });
});
