import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, createTestControl, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * Yıllık plan — yıl bazlı kapsam ve takvim (kullanıcı kararı 2026-11):
 * - Sıklık ve uygulama ayları her yıl için ayrıdır: 6 aylık bir kontrol 2031'de Ocak–Temmuz,
 *   2032'de Mart–Eylül planlanıp uygulanabilir; bir yıl diğerini etkilemez.
 * - Kapsam matrisi: sayfa yılı değişmeden başka yılların kapsam durumu okunur ve o yılın taslağına yazılır.
 */
describe('E2E — Yıllık plan: yıl bazlı kapsam ve takvim', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    const base = '/controls/annual-plan';
    const ws = async (year: number, q = '') => (await http().get(`${base}/${year}/workspace?scope=ORG${q}`).set(as('planner')).expect(200)).body;

    async function planYear(year: number, controlId: string, referenceMonth: number) {
        const w = await ws(year);
        await http().post(`${base}/${year}/draft/items?scope=ORG`).set(as('planner')).send({
            expectedRevision: w.draftRevision,
            items: [{ controlId, inScope: true, frequency: 'SEMI_ANNUAL', referenceMonth, assigneeId: id.first, secondControllerId: id.second }],
        }).expect(201);
        let w2 = await ws(year);
        await http().post(`${base}/${year}/submit`).set(as('planner')).send({ expectedRevision: w2.draftRevision }).expect(201);
        w2 = await ws(year);
        await http().post(`${base}/${year}/approve`).set(as('approver')).send({ expectedRevision: w2.draftRevision }).expect(201);
        w2 = await ws(year);
        const res = await http().post(`${base}/${year}/apply`).set(as('planner')).send({ expectedRevision: w2.draftRevision }).expect(201);
        expect(res.body.applied).toBe(true);
    }

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        for (const [key, role] of [['planner', 'RISK_CONTROL_MANAGER'], ['approver', 'RISK_CONTROL_MANAGER'], ['first', 'AUDITOR'], ['second', 'RISK_CONTROL_MANAGER']] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `my-${key}@e2e.local`, firstName: key, lastName: 'Plan' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `my-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => { await app.close(); });

    it('6 aylık kontrol: 2031 Ocak–Temmuz, 2032 Mart–Eylül; her yılın takvimi ve testleri ayrı', async () => {
        const c = await createTestControl(prisma, { ownerId: id.planner });
        await prisma.control.update({ where: { id: c.id }, data: { frequency: 'SEMI_ANNUAL' } });

        await planYear(2031, c.id, 1);
        await planYear(2032, c.id, 3);

        const s31 = await prisma.controlYearScope.findFirstOrThrow({ where: { controlId: c.id, year: 2031 } });
        const s32 = await prisma.controlYearScope.findFirstOrThrow({ where: { controlId: c.id, year: 2032 } });
        expect(s31).toMatchObject({ referenceMonth: 1, selectedMonths: ['Ocak', 'Temmuz'] });
        expect(s32).toMatchObject({ referenceMonth: 3, selectedMonths: ['Mart', 'Eylül'] });

        const row31 = (await ws(2031, `&search=${c.controlId}`)).data[0];
        const row32 = (await ws(2032, `&search=${c.controlId}`)).data[0];
        expect(row31).toMatchObject({ effectiveReferenceMonth: 1, effectiveSelectedMonths: ['Ocak', 'Temmuz'] });
        expect(row32).toMatchObject({ effectiveReferenceMonth: 3, effectiveSelectedMonths: ['Mart', 'Eylül'] });

        // Aylık iş yükü grafiği de yıla özel ayları sayar.
        expect((await ws(2031)).workload.byMonth.map((n: number, i: number) => (n ? i : -1)).filter((i: number) => i >= 0)).toEqual([0, 6]);
        expect((await ws(2032)).workload.byMonth.map((n: number, i: number) => (n ? i : -1)).filter((i: number) => i >= 0)).toEqual([2, 8]);

        const tests32 = await prisma.controlTest.findMany({ where: { scopeId: s32.id, deletedAt: null }, select: { periodKey: true }, orderBy: { periodKey: 'asc' } });
        expect(tests32.map(t => t.periodKey)).toEqual(['M03', 'M09']);
    });

    it('kapsam matrisi: diğer yılların durumu okunur; başka yıla işaretleme o yılın taslağına yazılır, sayfa yılı etkilenmez', async () => {
        const c = await createTestControl(prisma, { ownerId: id.planner });
        let m = (await http().get(`${base}/scope-matrix?scope=ORG&years=2033&years=2034&controlIds=${c.id}`).set(as('planner')).expect(200)).body;
        expect(m.years).toEqual([
            expect.objectContaining({ year: 2033, draftRevision: 0, editable: true }),
            expect.objectContaining({ year: 2034, draftRevision: 0, editable: true }),
        ]);
        expect(m.cells[c.id]).toEqual({ 2033: { inScope: false, pendingAction: 'NONE' }, 2034: { inScope: false, pendingAction: 'NONE' } });
        expect(await prisma.annualPlanDraft.count({ where: { year: { in: [2033, 2034] } } })).toBe(0); // salt okuma

        await http().post(`${base}/2034/draft/items?scope=ORG`).set(as('planner')).send({ expectedRevision: 0, items: [{ controlId: c.id, inScope: true, assigneeId: id.first, secondControllerId: id.second }] }).expect(201);
        m = (await http().get(`${base}/scope-matrix?scope=ORG&years=2033&years=2034&controlIds=${c.id}`).set(as('planner')).expect(200)).body;
        expect(m.cells[c.id][2034]).toEqual({ inScope: true, pendingAction: 'ADD' });
        expect(m.cells[c.id][2033].inScope).toBe(false);
        expect(m.years.find((y: any) => y.year === 2034).draftRevision).toBe(1);

        // Onay bekleyen yıl düzenlenemez olarak işaretlenir.
        const w = await ws(2034);
        await http().post(`${base}/2034/submit`).set(as('planner')).send({ expectedRevision: w.draftRevision }).expect(201);
        m = (await http().get(`${base}/scope-matrix?scope=ORG&years=2034&controlIds=${c.id}`).set(as('planner')).expect(200)).body;
        expect(m.years[0]).toMatchObject({ draftStatus: 'PENDING_APPROVAL', editable: false });

        await http().get(`${base}/scope-matrix?scope=ORG&years=2034&controlIds=${c.id}`).set(as('first')).expect(403);
    });
    it('yıl aktarımında ana kimliği korur ve hedef yıl değişikliklerini izole eder', async () => {
        const sourceYear = 2041;
        const targetYear = 2042;
        const source = await http().post('/controls').set(as('planner')).send({
            name: 'Kaynak kontrol', description: 'Kaynak tanım', planningYear: sourceYear, frequency: 'MONTHLY',
        }).expect(201);
        const controlId = source.body.id;
        const code = source.body.controlId;
        expect(code).toMatch(/^BTK-\d{4,}$/);
        await http().post('/controls/planning/years').set(as('planner')).send({ year: targetYear, copyTeam: false }).expect(201);
        const transfer = { sourceYear, targetYear, groups: ['INVENTORY'] };
        await http().post('/controls/planning/years/transfer').set(as('first')).send({ ...transfer, preview: true }).expect(403);
        const preview = await http().post('/controls/planning/years/transfer').set(as('planner')).send({ ...transfer, preview: true }).expect(201);
        expect(preview.body).toMatchObject({ inventory: 1, draftRows: 0 });
        expect(await prisma.controlInventoryYear.count({ where: { controlId, year: targetYear } })).toBe(0);
        const run = () => http().post('/controls/planning/years/transfer').set(as('planner')).send({ ...transfer, preview: false }).expect(201);
        expect((await run()).body.inventory).toBe(1);
        expect((await run()).body.inventory).toBe(0);
        expect(await prisma.controlTest.count({ where: { controlId, year: targetYear } })).toBe(0);
        await http().put(`/controls/${controlId}`).set(as('planner')).send({ planningYear: targetYear, description: 'Hedef tanım' }).expect(200);
        for (const [year, description] of [[sourceYear, 'Kaynak tanım'], [targetYear, 'Hedef tanım']] as const) {
            const item = await http().get(`/controls/${controlId}?planningYear=${year}`).set(as('planner')).expect(200);
            expect(item.body).toMatchObject({ id: controlId, controlId: code, description });
        }
        await planYear(sourceYear, controlId, 2);
        await planYear(targetYear, controlId, 2);
        for (const year of [sourceYear, targetYear]) {
            const test = await prisma.controlTest.findFirstOrThrow({ where: { year, controlId, testSequence: 1 } });
            expect(test.testNo).toBe(`${year}-${code}-T1`);
            await http().get(`/controls/tests/${test.id}`).set(as('first')).expect(200);
        }
    });

    it('onaylı planda yalnız seçili kontrol için test üretir ve aya özel atamayı uygular', async () => {
        const year = 2050;
        const controls = await Promise.all(['Birinci kontrol', 'İkinci kontrol'].map(name =>
            http().post('/controls').set(as('planner')).send({ name, description: name, planningYear: year, frequency: 'MONTHLY' }).expect(201),
        ));
        const [first, second] = controls.map(response => response.body.id);
        const start = await ws(year);
        await http().post(`${base}/${year}/draft/items?scope=ORG`).set(as('planner')).send({
            expectedRevision: start.draftRevision,
            items: [
                { controlId: first, inScope: true, assigneeId: id.first, secondControllerId: id.second,
                    plannedStartDate: `${year}-07-01`,
                    monthAssignments: [{ month: 7, assigneeId: id.approver, secondControllerId: id.second }] },
                { controlId: second, inScope: true, assigneeId: id.first, secondControllerId: id.second },
            ],
        }).expect(201);
        let workspace = await ws(year);
        await http().post(`${base}/${year}/submit`).set(as('planner')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        workspace = await ws(year);
        await http().post(`${base}/${year}/approve`).set(as('approver')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        workspace = await ws(year);
        const apply = (revision: number, controlIds?: string[]) =>
            http().post(`${base}/${year}/apply`).set(as('planner')).send({ expectedRevision: revision, controlIds });
        const revision = workspace.draftRevision;
        expect((await apply(revision, [first]).expect(201)).body).toMatchObject({ applied: true, tasksCreated: 6 });
        await apply(revision, [first]).expect(409);
        const tests = await prisma.controlTest.findMany({ where: { year }, orderBy: { testSequence: 'asc' } });
        expect(tests).toHaveLength(6);
        expect(tests.every(test => test.controlId === first)).toBe(true);
        expect(tests[0]).toMatchObject({ assigneeId: id.approver, testSequence: 1, periodKey: 'M07' });
        expect(tests[1]).toMatchObject({ assigneeId: id.first, testSequence: 2, periodKey: 'M08' });
        workspace = await ws(year);
        expect((await apply(workspace.draftRevision).expect(201)).body).toMatchObject({ applied: true, tasksCreated: 12 });
        expect(await prisma.controlTest.count({ where: { year, controlId: second } })).toBe(12);
        expect(await prisma.controlTest.count({ where: { year, controlId: first } })).toBe(6);
    });

    it('taslak dönemlerinin kimliği ay taşımasında ve ilk test üretiminde korunur', async () => {
        const year = 2052;
        const created = await http().post('/controls').set(as('planner'))
            .send({ name: 'Dönem kimliği', description: 'Dönem kimliği', planningYear: year }).expect(201);
        const controlId = created.body.id;
        const save = async (referenceMonth: number) => {
            const workspace = await ws(year);
            await http().post(`${base}/${year}/draft/items?scope=ORG`).set(as('planner')).send({
                expectedRevision: workspace.draftRevision,
                items: [{ controlId, inScope: true, frequency: 'QUARTERLY', referenceMonth, assigneeId: id.first, secondControllerId: id.second }],
            }).expect(201);
            return prisma.annualPlanDraftOccurrence.findMany({ where: { draftItem: { controlId, draft: { year } }, active: true },
                orderBy: { slot: 'asc' }, select: { id: true, periodKey: true } });
        };
        const before = await save(2);
        const after = await save(3);
        expect(before.map(row => row.periodKey)).toEqual(['M02', 'M05', 'M08', 'M11']);
        expect(after.map(row => row.periodKey)).toEqual(['M03', 'M06', 'M09', 'M12']);
        expect(after.map(row => row.id)).toEqual(before.map(row => row.id));
        expect(await prisma.controlTest.count({ where: { controlId, year } })).toBe(0);
        const analysis = await http().get(`/controls/planning/${year}/analysis`).set(as('planner')).expect(200);
        expect(analysis.body.rows.find((row: { controlId: string }) => row.controlId === controlId).occurrences)
            .toEqual(after.map(row => expect.objectContaining(row)));
        let workspace = await ws(year);
        await http().post(`${base}/${year}/submit`).set(as('planner')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        workspace = await ws(year);
        await http().post(`${base}/${year}/approve`).set(as('approver')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        workspace = await ws(year);
        await http().post(`${base}/${year}/apply`).set(as('planner')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        const applied = await prisma.controlTest.findMany({ where: { controlId, year }, orderBy: { testSequence: 'asc' } });
        expect(applied.map(row => row.planningOccurrenceId)).toEqual(after.map(row => row.id));
    });

    it('yıllık risk, mevzuat ve organizasyon değişikliklerini kaynak yıldan ayırır', async () => {
        const sourceYear = 2053;
        const targetYear = 2054;
        const directorate = await prisma.directorate.create({ data: { name: 'Kapsam Direktörlüğü' } });
        for (const year of [sourceYear, targetYear]) {
            await http().post('/controls/planning/years').set(as('planner')).send({ year, copyTeam: false }).expect(201);
        }
        const control = (await http().post('/controls').set(as('planner')).send({
            name: 'Yıllık eşleştirme', description: 'Yıllık eşleştirme', planningYear: sourceYear, directorateId: directorate.id,
        }).expect(201)).body;
        const category = await prisma.riskCategory.create({ data: { name: 'Yıllık eşleştirme' } });
        const risk = await prisma.risk.create({ data: { riskId: 'R-YEAR-MAPPING', name: 'Yıllık risk', description: 'Yıllık risk',
            ownerId: id.planner, categoryId: category.id } });
        const regulation = await prisma.regulation.create({ data: { code: 'YEAR-MAPPING', name: 'Yıllık mevzuat', issuer: 'Test' } });
        const article = await prisma.regulationArticle.create({ data: { regulationId: regulation.id, articleCode: '1', title: 'Kapsam', description: 'Kapsam' } });
        const mapping = (actor: string, year: number, kind: 'RISK' | 'REGULATION', targetId: string, linked: boolean) =>
            http().put(`/controls/${control.id}/annual-mappings`).set(as(actor)).send({ planningYear: year, kind, targetId, linked });
        await mapping('first', sourceYear, 'RISK', risk.id, true).expect(403);
        await mapping('planner', sourceYear, 'RISK', risk.id, true).expect(200);
        await mapping('planner', sourceYear, 'REGULATION', article.id, true).expect(200);
        const transfers = '/controls/planning/years/transfer';
        await http().post(transfers).set(as('planner')).send({ sourceYear, targetYear, groups: ['INVENTORY'], preview: false }).expect(201);
        await http().post(transfers).set(as('planner')).send({ sourceYear, targetYear, groups: ['RISKS', 'REGULATIONS', 'ORGANIZATION'], preview: false })
            .expect(201).expect(({ body }) => expect(body.mappings).toBe(1));
        await mapping('planner', targetYear, 'RISK', risk.id, false).expect(200);
        await http().put(`/controls/planning/years/${targetYear}/organization`).set(as('planner')).send({
            kind: 'DIRECTORATE', id: directorate.id, name: 'Hedef yıl direktörlüğü', isActive: true,
        }).expect(200);
        const inventory = async (year: number) => {
            const result = await http().get(`/controls?planningYear=${year}`).set(as('planner')).expect(200);
            return result.body.data.find((row: { id: string }) => row.id === control.id);
        };
        expect(await inventory(sourceYear)).toMatchObject({ directorate: directorate.name,
            risks: [expect.objectContaining({ riskId: risk.id })], regulations: [expect.objectContaining({ id: article.id })] });
        expect(await inventory(targetYear)).toMatchObject({ directorate: 'Hedef yıl direktörlüğü',
            risks: [], regulations: [expect.objectContaining({ id: article.id })] });
        expect(await prisma.controlRiskMapping.count({ where: { controlId: control.id } })).toBe(0);
    });

    it('geçmiş dönem testlerini gerekçe ve ayrı yönetici onayıyla üretir', async () => {
        const year = 2020;
        const control = (await http().post('/controls').set(as('planner'))
            .send({ name: 'Geçmiş dönem', description: 'Geçmiş dönem', planningYear: year, frequency: 'ANNUAL' }).expect(201)).body;
        await http().post(`/controls/${control.id}/scope`).set(as('planner'))
            .send({ years: [year], includePastPeriods: true }).expect(403);
        const revision = (await ws(year)).draftRevision;
        const change = { controlId: control.id, inScope: true, frequency: 'ANNUAL', assigneeId: id.first, secondControllerId: id.second };
        const draft = (item: Record<string, unknown>, expectedRevision: number) => http().post(`${base}/${year}/draft/items?scope=ORG`)
            .set(as('planner')).send({ expectedRevision, items: [item] }).expect(201);
        await draft(change, revision);
        const preview = () => http().post(`${base}/${year}/preview`).set(as('planner')).expect(201);
        expect((await preview()).body.taskSummary.toCreate).toBe(0);
        await draft({ ...change, retrospectiveReason: 'Geçmiş dönem için denetim izini tamamla' }, (await ws(year)).draftRevision);
        expect((await preview()).body).toMatchObject({ taskSummary: { toCreate: 1 }, retrospectivePlans: [{ controlId: control.id }] });
        let workspace = await ws(year);
        await http().post(`${base}/${year}/apply`).set(as('planner')).send({ expectedRevision: workspace.draftRevision }).expect(409);
        await http().post(`${base}/${year}/submit`).set(as('planner')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        workspace = await ws(year);
        await http().post(`${base}/${year}/approve`).set(as('planner')).send({ expectedRevision: workspace.draftRevision }).expect(403);
        await http().post(`${base}/${year}/approve`).set(as('approver')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        workspace = await ws(year);
        await http().post(`${base}/${year}/apply`).set(as('planner')).send({ expectedRevision: workspace.draftRevision }).expect(201);
        const test = await prisma.controlTest.findFirstOrThrow({ where: { controlId: control.id, year } });
        expect(test.testNo).toBe(`${year}-${control.controlId}-T1`);
        expect(await prisma.auditLog.count({ where: { action: 'ANNUAL_PLAN_RETROSPECTIVE_APPLIED' } })).toBe(1);
    });

});
