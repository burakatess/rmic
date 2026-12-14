import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * Kontrol Yönetimi revizyonu — Aşama 1 (Takvim + test üretimi, 2026-12):
 * 1) "Yıllık BT İç Kontrol Planını Üret" envanterdeki kontrolleri taslağa alır; tekrar çalıştırmak çoğaltmaz, test üretmez.
 * 2) Onaylı plandan yalnız seçili kontrollerin testleri üretilebilir; kalanlar sonra üretilir, aynı dönem için ikinci test oluşmaz.
 * 3) Takvimde üretilmiş bekleyen testi düzensiz bir aya taşımak testi günceller (kimliği ve kodu korunur), yeni test açmaz.
 */
describe('E2E — Takvim ve kontrol testi üretimi (Aşama 1)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const year = 2035;
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    const workspace = async () => (await http().get(`/controls/annual-plan/${year}/workspace?scope=ORG&pageSize=1`).set(as('mgr')).expect(200)).body;
    const saveItems = async (items: unknown[]) => {
        const ws = await workspace();
        await http().post(`/controls/annual-plan/${year}/draft/items?scope=ORG`).set(as('mgr')).send({ expectedRevision: ws.draftRevision, items }).expect(201);
    };
    const submitAndApprove = async () => {
        let ws = await workspace();
        await http().post(`/controls/annual-plan/${year}/submit`).set(as('mgr')).send({ expectedRevision: ws.draftRevision }).expect(201);
        ws = await workspace();
        await http().post(`/controls/annual-plan/${year}/approve`).set(as('mgr2')).send({ expectedRevision: ws.draftRevision }).expect(201);
        return workspace();
    };
    const apply = async (controlIds?: string[]) => {
        const ws = await workspace();
        const body = (await http().post(`/controls/annual-plan/${year}/apply`).set(as('mgr')).send({ expectedRevision: ws.draftRevision, ...(controlIds ? { controlIds } : {}) }).expect(201)).body;
        expect(body.applied).toBe(true);
        return body;
    };
    const liveTests = (controlId: string) => prisma.controlTest.findMany({
        where: { controlId, year, deletedAt: null, status: { notIn: ['IPTAL', 'KAPSAM_DISI'] } }, orderBy: { plannedDate: 'asc' },
    });

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        for (const [key, role] of [['mgr', 'RISK_CONTROL_MANAGER'], ['mgr2', 'RISK_CONTROL_MANAGER'], ['tester', 'AUDITOR'], ['tester2', 'AUDITOR']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `ktu-${key}@e2e.local`, firstName: key, lastName: 'Ktu' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `ktu-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
        for (const [key, code, frequency] of [['quarterly', 'BTK-7801', 'QUARTERLY'], ['monthly', 'BTK-7802', 'MONTHLY']] as const) {
            id[key] = (await http().post('/controls').set(as('mgr')).send({ controlId: code, description: `Takvim ${frequency}`, frequency, planningYear: year }).expect(201)).body.id;
        }
    });
    afterAll(async () => { await app.close(); });

    it('Planı Üret envanteri taslağa alır; tekrar çalıştırmak çoğaltmaz ve test üretmez', async () => {
        const first = (await http().post(`/controls/annual-plan/${year}/generate-from-inventory?scope=ORG`).set(as('mgr')).send({}).expect(201)).body;
        // İkinci çalıştırma değişiklik yapmadığı için denetim kaydı yazmaz.
        expect(first).toMatchObject({ created: 2, alreadyPlanned: 0, year });
        const second = (await http().post(`/controls/annual-plan/${year}/generate-from-inventory?scope=ORG`).set(as('mgr')).send({}).expect(201)).body;
        expect(second).toMatchObject({ created: 0, alreadyPlanned: 2 });
        const draft = await prisma.annualPlanDraft.findFirstOrThrow({ where: { year }, include: { items: true } });
        expect(draft.items.map(item => item.controlId).sort()).toEqual([id.quarterly, id.monthly].sort());
        expect(await prisma.controlTest.count({ where: { year } })).toBe(0);
        expect(await prisma.auditLog.count({ where: { action: 'ANNUAL_PLAN_GENERATE_FROM_INVENTORY' } })).toBe(1);
        // Salt okunur rol planı üretemez.
        await http().post(`/controls/annual-plan/${year}/generate-from-inventory?scope=ORG`).set(as('tester')).send({}).expect(403);
    });

    it('yalnız seçili kontrolün testleri üretilir; kalanlar sonra üretilir, dönem başına tek test oluşur', async () => {
        await saveItems([
            { controlId: id.quarterly, inScope: true, frequency: 'QUARTERLY', referenceMonth: 1, assigneeId: id.tester, secondControllerId: id.mgr2 },
            { controlId: id.monthly, inScope: true, frequency: 'MONTHLY', assigneeId: id.tester2, secondControllerId: id.mgr2 },
        ]);
        await submitAndApprove();
        await apply([id.quarterly]);
        const quarterly = await liveTests(id.quarterly);
        expect(quarterly.map(t => t.testNo)).toEqual(['2035-BTK-7801-T1', '2035-BTK-7801-T2', '2035-BTK-7801-T3', '2035-BTK-7801-T4']);
        expect(quarterly.map(t => t.plannedDate!.getMonth() + 1)).toEqual([1, 4, 7, 10]);
        expect(await liveTests(id.monthly)).toHaveLength(0);
        expect((await workspace()).draftStatus).toBe('APPROVED');

        await apply();
        expect(await liveTests(id.monthly)).toHaveLength(12);
        expect(await liveTests(id.quarterly)).toHaveLength(4);
        expect((await workspace()).draftStatus).toBe('APPLIED');
        // Tam üretimde de kalemler damgalanır: takvim yalnız gerçekten bekleyen değişiklikleri "onay bekliyor" gösterir.
        expect(await prisma.annualPlanDraftItem.count({ where: { draft: { year }, appliedAt: null } })).toBe(0);
    });

    it('geçerlilik ve süreyi önizler, onaydan sonra yalnız geçerlilik dışındaki bekleyen testleri kaldırır', async () => {
        const before = await liveTests(id.monthly);
        await prisma.controlTest.update({ where: { id: before[0].id }, data: { status: 'ONAYLANDI' } });
        const settings = {
            controlId: id.monthly, inScope: true, plannedStartDate: `${year}-06-01`,
            prepHours: 2, execHours: 3, evalHours: 0, secondReviewHours: 0,
        };
        const simulation = (await http().post(`/controls/planning/${year}/calendar-preview`).set(as('mgr')).send(settings).expect(201)).body;
        expect(simulation).toMatchObject({ unitTotal: 5, workload: 35, testMonths: [6, 7, 8, 9, 10, 11, 12] });
        expect((await workspace()).draftStatus).toBe('APPLIED');
        expect(await liveTests(id.monthly)).toHaveLength(12);

        await saveItems([settings]);
        await submitAndApprove();
        const preview = (await http().post(`/controls/annual-plan/${year}/preview`).set(as('mgr')).send({}).expect(201)).body;
        expect(preview.taskSummary).toMatchObject({ toCreate: 0, toCancel: 4, moved: 0, protectedCount: 1 });
        await apply();

        const after = await liveTests(id.monthly);
        expect(after.map(test => test.id)).toEqual([before[0].id, ...before.slice(5).map(test => test.id)]);
        expect(after[0].status).toBe('ONAYLANDI');
        const scope = await prisma.controlYearScope.findUniqueOrThrow({ where: { controlId_year: { controlId: id.monthly, year } } });
        expect(scope.plannedStartDate?.toISOString().slice(0, 10)).toBe(`${year}-06-01`);
        expect(scope.execHours).toBe(3);
    });

    it('üretilmiş bekleyen test düzensiz bir aya taşınınca aynı test güncellenir (kod korunur), yeni test oluşmaz', async () => {
        const before = await liveTests(id.quarterly);
        const april = before.find(t => t.plannedDate!.getMonth() === 3)!;
        // Nisan → Mayıs: Ocak/Mayıs/Temmuz/Ekim düzenli bir çeyrek grubu değildir → referenceMonth null + özel aylar.
        await saveItems([{ controlId: id.quarterly, inScope: true, frequency: 'QUARTERLY', referenceMonth: null, selectedMonths: ['Ocak', 'Mayıs', 'Temmuz', 'Ekim'] }]);
        const draftItem = await prisma.annualPlanDraftItem.findFirstOrThrow({ where: { controlId: id.quarterly, draft: { year } } });
        // Yalnız değişen kalem yeniden açılır.
        expect((await prisma.annualPlanDraftItem.findMany({ where: { draft: { year }, appliedAt: null } })).map(item => item.controlId)).toEqual([id.quarterly]);
        expect(draftItem).toMatchObject({ referenceMonth: null, selectedMonths: ['Ocak', 'Mayıs', 'Temmuz', 'Ekim'] });

        await submitAndApprove();
        const preview = (await http().post(`/controls/annual-plan/${year}/preview`).set(as('mgr')).send({ controlIds: [id.quarterly] }).expect(201)).body;
        expect(preview.toModify.map((m: any) => m.controlId)).toEqual([id.quarterly]);
        expect(preview.taskSummary).toMatchObject({ toCreate: 0, toCancel: 0, moved: 1 });
        await apply();

        const after = await liveTests(id.quarterly);
        expect(after).toHaveLength(4);
        expect(after.map(t => t.plannedDate!.getMonth() + 1)).toEqual([1, 5, 7, 10]);
        const moved = after.find(t => t.id === april.id)!;
        expect(moved.testNo).toBe(april.testNo);
        expect(moved.plannedDate!.getMonth()).toBe(4);
        expect(await prisma.controlTest.count({ where: { controlId: id.quarterly, year } })).toBe(4);
        const scope = await prisma.controlYearScope.findUniqueOrThrow({ where: { controlId_year: { controlId: id.quarterly, year } } });
        expect(scope).toMatchObject({ referenceMonth: null });
        expect([...scope.selectedMonths].sort()).toEqual(['Ekim', 'Mayıs', 'Ocak', 'Temmuz'].sort());
    });
});
