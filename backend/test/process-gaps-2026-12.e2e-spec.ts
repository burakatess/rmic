import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, createTestControl, createTestControlTest, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * 2026-12-01 süreç senaryo testinde bulunan hatalar (docs/test-results/process-scenarios-2026-12-01.md):
 *  1. Kontrol testini yalnız atanmış kontrolcü yürütür (başka denetçi/yönetici başlatamaz, kaydedemez, tamamlayamaz).
 *  3. Uygulanmış planda takvim değişince geçmiş dönemler için görev açılmaz (ilk uygulamayla aynı kural).
 *  4. Önizleme, bu yıl kalan dönemi olmadığı için görev oluşmayacak kontrolleri uyarır.
 *  5. Onaylanmamış aksiyon planı tamamlanamaz.
 *  6. Yeni/değişen aksiyon termini bugünden önce olamaz.
 *  7. Mutabakat adımları denetim izine açık olay adlarıyla yazılır (SIEM).
 *  8. Atanmamış onaycı / kendi testini onaylayan 403 alır (400 değil).
 */
describe('E2E — süreç senaryo testi düzeltmeleri (2026-12)', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const tok: Record<string, string> = {};
    const id: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().split('T')[0];
    const YEAR = new Date().getFullYear();
    const base = '/controls/annual-plan';
    const ws = async () => (await http().get(`${base}/${YEAR}/workspace?scope=ORG`).set(as('planner')).expect(200)).body;

    async function applyPlan(items: Record<string, unknown>[]) {
        let w = await ws();
        await http().post(`${base}/${YEAR}/draft/items?scope=ORG`).set(as('planner')).send({ expectedRevision: w.draftRevision, items }).expect(201);
        w = await ws();
        const preview = (await http().post(`${base}/${YEAR}/preview?scope=ORG`).set(as('planner')).send({ expectedRevision: w.draftRevision }).expect(201)).body;
        await http().post(`${base}/${YEAR}/submit?scope=ORG`).set(as('planner')).send({ expectedRevision: w.draftRevision }).expect(201);
        w = await ws();
        await http().post(`${base}/${YEAR}/approve?scope=ORG`).set(as('approver')).send({ expectedRevision: w.draftRevision }).expect(201);
        w = await ws();
        await http().post(`${base}/${YEAR}/apply?scope=ORG`).set(as('planner')).send({ expectedRevision: w.draftRevision }).expect(201);
        return preview;
    }

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        for (const [key, role] of [
            ['planner', 'RISK_CONTROL_MANAGER'], ['approver', 'RISK_CONTROL_MANAGER'], ['checker', 'RISK_CONTROL_MANAGER'],
            ['maker', 'AUDITOR'], ['other', 'AUDITOR'], ['owner', 'AUDITEE'],
        ] as const) {
            const u = await createTestUser(prisma, roles[role], { email: `pg-${key}@e2e.local`, firstName: key, lastName: 'Senaryo' });
            id[key] = u.id;
            tok[key] = (await http().post('/auth/login').send({ email: `pg-${key}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
    });
    afterAll(async () => { await app.close(); });

    it('1. kontrol testini yalnız atanmış kontrolcü yürütür', async () => {
        const c = await createTestControl(prisma, { ownerId: id.planner });
        const t = await createTestControlTest(prisma, { controlId: c.id, assigneeId: id.maker, secondControllerId: id.checker });
        const P = `/controls/tests/${t.id}`;

        await http().patch(`${P}/start`).set(as('other')).expect(403);
        await http().patch(`${P}/start`).set(as('planner')).expect(403); // atanmamış yönetici
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('BEKLIYOR');
        // Workflow panosu da aynı kuralı uygular.
        await http().post(`/workflow/CONTROL_TEST/${t.id}/transition`).set(as('other')).send({ action: 'START' }).expect(403);

        await http().patch(`${P}/start`).set(as('maker')).expect(200);
        await http().patch(`${P}/draft`).set(as('other')).send({ contentVersion: 0, resultText: 'başkası' }).expect(403);
        await http().patch(`${P}/complete`).set(as('other')).send({ findingStatus: 'BULGUSU_YOK' }).expect(403);
        await http().put(`${P}/finding-links`).set(as('other')).send({ findingIds: [] }).expect(403);
        const detail = (await http().get(P).set(as('other')).expect(200)).body;
        expect(detail.capabilities).toMatchObject({ canEditContent: false, canComplete: false });

        await http().patch(`${P}/complete`).set(as('maker')).send({ findingStatus: 'BULGUSU_YOK', resultText: 'Uygun' }).expect(200);
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('TAMAMLANDI');
    });

    it('1b. atanmamış (plansız) testi başlatan kişi kontrolcü olur; sonra başkası yürütemez', async () => {
        const c = await createTestControl(prisma, { ownerId: id.planner });
        const t = await createTestControlTest(prisma, { controlId: c.id, secondControllerId: id.checker });
        await http().patch(`/controls/tests/${t.id}/start`).set(as('other')).expect(200);
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: t.id } })).assigneeId).toBe(id.other);
        await http().patch(`/controls/tests/${t.id}/complete`).set(as('maker')).send({ findingStatus: 'BULGUSU_YOK' }).expect(403);
    });

    it('3 + 4. plan revizyonu geçmiş dönem görevi açmaz; önizleme görevsiz kalacak kontrolü uyarır', async () => {
        const month = new Date().getMonth() + 1; // 1-12
        const c = await createTestControl(prisma, { ownerId: id.planner });
        await applyPlan([{ controlId: c.id, inScope: true, frequency: 'MONTHLY', assigneeId: id.maker, secondControllerId: id.checker }]);
        const scope = await prisma.controlYearScope.findFirstOrThrow({ where: { controlId: c.id, year: YEAR } });

        // 3 aylık, referans ayı Aralık: Mart/Haziran/Eylül/Aralık — geçmiş olanlar için görev açılmamalı.
        await applyPlan([{ controlId: c.id, inScope: true, frequency: 'QUARTERLY', referenceMonth: 12, assigneeId: id.maker, secondControllerId: id.checker }]);
        const now = new Date();
        const pastOpen = await prisma.controlTest.findMany({
            where: { scopeId: scope.id, status: 'BEKLIYOR', periodEnd: { lt: now }, createdAt: { gte: new Date(now.getTime() - 60_000) } },
            select: { periodKey: true },
        });
        expect(pastOpen).toEqual([]);
        const live = await prisma.controlTest.findMany({ where: { scopeId: scope.id, status: 'BEKLIYOR' }, select: { periodKey: true } });
        expect(live.map(t => t.periodKey)).toEqual(['M12']);

        // 4. Bu yıl referans ayı geçmiş yıllık kontrol: önizleme uyarır, plan yine uygulanabilir (engel değil).
        if (month === 1) return; // Ocak'ta geçmiş ay yok
        const c2 = await createTestControl(prisma, { ownerId: id.planner });
        const preview = await applyPlan([{ controlId: c2.id, inScope: true, frequency: 'ANNUAL', referenceMonth: month - 1, assigneeId: id.maker, secondControllerId: id.checker }]);
        expect(preview.blocked).toBe(false);
        expect(preview.noUpcomingTasks).toEqual([expect.objectContaining({ controlId: c2.id, frequency: 'ANNUAL' })]);
        expect(await prisma.controlTest.count({ where: { controlId: c2.id } })).toBe(0);
    });

    it('5. onaylanmamış aksiyon planı tamamlanamaz; onaydan sonra sahibi tamamlar', async () => {
        const f = await http().post('/findings').set(as('maker')).send({
            description: 'Aksiyon planı onayı testi için bulgu açıklaması', summary: 'Plan onayı', severity: 'HIGH',
            firstControllerId: id.maker, secondControllerId: id.checker,
        }).expect(201);
        const a = await http().post(`/findings/${f.body.id}/actions`).set(as('maker')).send({
            description: 'Onay bekleyen düzeltici aksiyon', ownerId: id.owner, dueDate: day(20),
            firstControllerId: id.maker, secondControllerId: id.checker,
        }).expect(201);

        const r = await http().post(`/actions/${a.body.id}/complete`).set(as('owner')).send({}).expect(400);
        expect(r.body.message).toContain('Aksiyon planı henüz onaylanmadı');
        await http().post(`/workflow/ACTION/${a.body.id}/transition`).set(as('maker')).send({ action: 'COMPLETE' }).expect(201);
        await http().post(`/actions/${a.body.id}/complete`).set(as('owner')).send({}).expect(400); // onay bekliyor
        await http().post(`/workflow/ACTION/${a.body.id}/transition`).set(as('checker')).send({ action: 'APPROVE' }).expect(201);
        await http().post(`/actions/${a.body.id}/complete`).set(as('owner')).send({}).expect(201);
        expect((await prisma.action.findUniqueOrThrow({ where: { id: a.body.id } })).status).toBe('COMPLETED');
    });

    it('6. geçmiş terminli aksiyon açılamaz, termin geçmişe çekilemez; terminine dokunmayan düzenleme serbest', async () => {
        const f = await http().post('/findings').set(as('maker')).send({
            description: 'Termin doğrulaması için bulgu açıklaması', summary: 'Termin', severity: 'HIGH',
            firstControllerId: id.maker, secondControllerId: id.checker,
        }).expect(201);
        const r = await http().post(`/findings/${f.body.id}/actions`).set(as('maker')).send({ description: 'Geçmiş termin', ownerId: id.owner, dueDate: day(-1) }).expect(400);
        expect(r.body.message).toContain('bugünden önce olamaz');
        const a = await http().post(`/findings/${f.body.id}/actions`).set(as('maker')).send({ description: 'Bugün termin', ownerId: id.owner, dueDate: day(0), firstControllerId: id.maker, secondControllerId: id.checker }).expect(201);
        await http().put(`/findings/${f.body.id}/actions/${a.body.id}`).set(as('maker')).send({ dueDate: day(-3) }).expect(400);
        // Gecikmiş (eski) aksiyon: termini değişmeden açıklaması düzenlenebilir.
        await prisma.action.update({ where: { id: a.body.id }, data: { dueDate: new Date(day(-10)) } });
        await http().put(`/findings/${f.body.id}/actions/${a.body.id}`).set(as('maker')).send({ description: 'Gecikmiş aksiyon açıklaması' }).expect(200);
        // Sahibin süre uzatması da geçmişe olamaz.
        await http().post(`/workflow/ACTION/${a.body.id}/transition`).set(as('maker')).send({ action: 'COMPLETE' }).expect(201);
        await http().post(`/workflow/ACTION/${a.body.id}/transition`).set(as('checker')).send({ action: 'APPROVE' }).expect(201);
        await http().post(`/actions/${a.body.id}/extend`).set(as('owner')).send({ newDueDate: day(-2), reason: 'Geçmiş tarih' }).expect(400);
        await http().post(`/actions/${a.body.id}/extend`).set(as('owner')).send({ newDueDate: day(15), reason: 'Tedarikçi gecikmesi' }).expect(201);
    });

    it('7. mutabakat adımları açık olay adlarıyla denetim izinde', async () => {
        const f = await http().post('/findings').set(as('maker')).send({
            description: 'Denetim izi olay adları için bulgu açıklaması', summary: 'SIEM', severity: 'HIGH',
            firstControllerId: id.maker, secondControllerId: id.checker,
        }).expect(201);
        const W = `/findings/${f.body.id}/workflow`;
        await http().post(`${W}/mutabakata-gonder`).set(as('maker')).expect(201);
        await http().post(`${W}/ic-kontrol-onayina-gonder`).set(as('maker')).send({ birimCevabi: 'İlk cevap' }).expect(201);
        await http().post(`${W}/mutabakat-geri-gonder`).set(as('checker')).send({ reason: 'Eksik' }).expect(201);
        await http().post(`${W}/ic-kontrol-onayina-gonder`).set(as('maker')).send({ birimCevabi: 'Düzeltilmiş cevap' }).expect(201);
        await http().post(`${W}/mutabakat-onayla`).set(as('checker')).send({}).expect(201);
        const logs = await prisma.auditLog.findMany({ where: { entityId: f.body.id, entityType: 'Finding' }, orderBy: { createdAt: 'asc' }, select: { action: true, userId: true } });
        expect(logs.map(l => l.action)).toEqual([
            'CREATE', 'FINDING_RECONCILIATION_SUBMIT', 'FINDING_RECONCILIATION_RESPONSE', 'FINDING_RECONCILIATION_RETURN',
            'FINDING_RECONCILIATION_RESPONSE', 'FINDING_RECONCILIATION_APPROVE',
        ]);
        expect(logs.at(-1)?.userId).toBe(id.checker);
    });

    it('8. atanmamış yönetici ve testi yapan kişi onay/iade denediğinde 403', async () => {
        const c = await createTestControl(prisma, { ownerId: id.planner });
        const t = await createTestControlTest(prisma, { controlId: c.id, assigneeId: id.maker, secondControllerId: id.checker });
        await http().patch(`/controls/tests/${t.id}/start`).set(as('maker')).expect(200);
        await http().patch(`/controls/tests/${t.id}/complete`).set(as('maker')).send({ findingStatus: 'BULGUSU_YOK' }).expect(200);
        const r = await http().patch(`/controls/tests/${t.id}/approve`).set(as('approver')).expect(403);
        expect(r.body.message).toContain('size atanmış bir onay değil');
        await http().patch(`/controls/tests/${t.id}/return`).set(as('approver')).send({ reason: 'Deneme' }).expect(403);
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('TAMAMLANDI');
        await http().patch(`/controls/tests/${t.id}/approve`).set(as('checker')).expect(200);
    });
});
