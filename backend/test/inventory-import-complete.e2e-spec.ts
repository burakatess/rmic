import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * Kontrol Envanteri Excel importu — "şablonla içe aktarılan kontrol eksiksiz olsun" (kullanıcı kararları 2026-12-05):
 *  1) Kontrol Alanı / Alt Alanı / Yöntemi örnek parametreleri yeni yılın varsayılan setinde gelir (zorunlu alan doldurulabilir).
 *  2) Envanter şablonunda Birinci/İkinci Kontrolcü sütunları vardır; ikisi de isteğe bağlıdır. Doluysa kontrol seçili yılın
 *     plan taslağına bu kontrolcülerle eklenir, boşsa yalnız envantere yazılır.
 *  3) Geçerlilik başlangıcı/bitişi sütunları envanter ve yıllık plan şablonlarında yoktur.
 */
describe('E2E — Kontrol Envanteri importu: eksiksiz kayıt', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const tok: Record<string, string> = {};
    const uid: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    const YEAR = 2031;
    const run = (rows: Record<string, string>[], dryRun: boolean, extra: Record<string, unknown> = {}) =>
        http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: YEAR, fileName: 'envanter.xlsx', fileHash: `h-${Math.random()}`, rows, dryRun, ...extra });
    const base = (description: string, extra: Record<string, string> = {}) => ({
        'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Adı': description.slice(0, 40), 'Kontrol Tanımı': description, 'GMY': '', 'Direktörlük': 'BGD',
        'Kontrol Alanı': 'Erişim Yönetimi', 'Kontrol Alt Alanı': 'Erişim gözden geçirme', 'Kontrol Türü': 'Teknik', 'Kontrol Niteliği': 'Tespit edici',
        'Kontrol Yöntemi': 'Yetki listesi inceleme', 'Kontrol Sıklığı': '3 Aylık', 'Teknik Derinlik': '2', 'Planlanan Aylar': '3,6,9,12',
        'Mehaz': 'SPK BS Tebliği 22.4', 'Test Adımları': 'Listeyi inceleyin.', 'Kontrolör Notu': 'Not', 'Planlama Notu': 'Plan notu', ...extra,
    });
    const draftItem = async (controlId: string) => prisma.annualPlanDraftItem.findFirst({ where: { controlId, draft: { year: YEAR } } });

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        const tester = await prisma.role.create({ data: { name: 'BT_TEST_YURUTUCU', baseRole: 'AUDITOR', permissions: ['control:view', 'control:test'] } });
        const approver = await prisma.role.create({ data: { name: 'BT_TEST_ONAYCI', baseRole: 'AUDITOR', permissions: ['control:view', 'control:approve'] } });
        const viewer = await prisma.role.create({ data: { name: 'BT_IZLEYICI', baseRole: 'AUDITOR', permissions: ['control:view'] } });
        uid.mgr = (await createTestUser(prisma, roles.RISK_CONTROL_MANAGER, { email: 'inv-mgr@e2e.local', firstName: 'Yönetici', lastName: 'Test' })).id;
        tok.mgr = (await http().post('/auth/login').send({ email: 'inv-mgr@e2e.local', password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        uid.k1 = (await createTestUser(prisma, tester.id, { email: 'k1@e2e.local', firstName: 'Ayşe', lastName: 'Kontrol' })).id;
        uid.k2 = (await createTestUser(prisma, approver.id, { email: 'k2@e2e.local', firstName: 'Mehmet', lastName: 'Onay' })).id;
        uid.k3 = (await createTestUser(prisma, tester.id, { email: 'k3@e2e.local', firstName: 'Zeynep', lastName: 'Kontrol' })).id;
        const both = await prisma.role.create({ data: { name: 'BT_IC_KONTROL', baseRole: 'AUDITOR', permissions: ['control:view', 'control:test', 'control:approve'] } });
        uid.k4 = (await createTestUser(prisma, both.id, { email: 'k4@e2e.local', firstName: 'Can', lastName: 'Kontrol' })).id;
        uid.v = (await createTestUser(prisma, viewer.id, { email: 'izleyici@e2e.local', firstName: 'İzleyici', lastName: 'Test' })).id;
        await prisma.directorate.create({ data: { name: 'Bilgi Güvenliği Direktörlüğü', code: 'BGD' } });
        await http().post('/controls/planning/years').set(as('mgr')).send({ year: YEAR }).expect(201);
    }, 120000);

    afterAll(async () => { await app.close(); });

    it('yeni yıl örnek Kontrol Alanı / Alt Alanı / Yöntemi parametreleriyle açılır; şablonda kontrolcü var, geçerlilik yok', async () => {
        const ref = (await http().get(`/controls/planning/${YEAR}/template-reference`).set(as('mgr')).expect(200)).body;
        const names = (group: string) => ref.params.filter((p: any) => p.group === group).map((p: any) => p.name);
        expect(names('ALAN')).toHaveLength(10);
        expect(names('ALAN')).toContain('Erişim Yönetimi');
        expect(ref.params.find((p: any) => p.group === 'ALTALAN' && p.name === 'Erişim gözden geçirme').parentCode).toBe('ALN01');
        expect(names('YONTEM')).toContain('Yetki listesi inceleme');
        expect(ref.inventoryColumns).toEqual(expect.arrayContaining(['Birinci Kontrolcü', 'İkinci Kontrolcü', 'Kontrol Alanı']));
        for (const cols of [ref.inventoryColumns, ref.planColumns]) {
            expect(cols).not.toContain('Geçerlilik Başlangıcı');
            expect(cols).not.toContain('Geçerlilik Bitişi');
        }
        expect(ref.fields.map((f: any) => f.key)).not.toEqual(expect.arrayContaining(['validFrom']));
        // Açılır listeler izne göre: test yürütücü birinci, onaycı ikinci listede; izni olmayan hiçbirinde yok.
        const emails = (list: any[]) => list.map((u) => u.email);
        expect(emails(ref.controllers.assignee)).toEqual(expect.arrayContaining(['k1@e2e.local', 'k3@e2e.local']));
        expect(emails(ref.controllers.assignee)).not.toContain('k2@e2e.local');
        expect(emails(ref.controllers.secondController)).toContain('k2@e2e.local');
        expect([...emails(ref.controllers.assignee), ...emails(ref.controllers.secondController)]).not.toContain('izleyici@e2e.local');
    });

    it('kontrolcülü EKLE satırı: kontrol eksiksiz yazılır ve yılın plan taslağına kontrolcülerle eklenir', async () => {
        const rows = [base('Ayrıcalıklı hesaplar üç ayda bir gözden geçirilir.', { 'Birinci Kontrolcü': 'k1@e2e.local', 'İkinci Kontrolcü': 'k2@e2e.local', 'İletişim Kişisi': 'k3@e2e.local' })];
        const pv = (await run(rows, true).expect(201)).body;
        expect(pv.summary).toMatchObject({ add: 1, error: 0 });
        const labels = pv.rows[0].changes.map((c: any) => c.label);
        expect(labels).toEqual(expect.arrayContaining(['Birinci Kontrolcü', 'İkinci Kontrolcü']));
        expect(pv.rows[0].plan).toBeUndefined(); // sunucu içi alan dışarı sızmaz
        expect(await prisma.annualPlanDraftItem.count()).toBe(0); // ön izleme yazmaz

        const ap = (await run(rows, false).expect(201)).body;
        expect(ap.result.written).toMatchObject({ created: 1, planItems: 1 });
        const c = await prisma.control.findFirstOrThrow({ where: { description: rows[0]['Kontrol Tanımı'] } });
        expect(c).toMatchObject({
            areaCode: 'ALN01', subAreaCode: 'ALT0103', kindCode: 'TUR01', methodCode: 'YNT04', nature: 'DETECTIVE', frequency: 'QUARTERLY',
            technicalDepth: 2, mehaz: 'SPK BS Tebliği 22.4', testSteps: 'Listeyi inceleyin.', notes: 'Not', planningNote: 'Plan notu', contactPersonId: uid.k3,
            selectedMonths: ['Mart', 'Haziran', 'Eylül', 'Aralık'], secondControllerId: null,
        });
        expect(await draftItem(c.id)).toMatchObject({ inScope: true, assigneeId: uid.k1, secondControllerId: uid.k2, frequency: 'QUARTERLY', selectedMonths: ['Mart', 'Haziran', 'Eylül', 'Aralık'] });
        const audit = await prisma.auditLog.findFirst({ where: { action: 'ANNUAL_PLAN_IMPORT', newValue: { path: ['origin'], equals: 'CONTROL_INVENTORY' } } });
        expect(audit).toBeTruthy();

        // Kontrol detayı, plan onaylanana kadar kontrolcüleri taslaktan gösterir.
        const detail = (await http().get(`/controls/${c.id}?planningYear=${YEAR}`).set(as('mgr')).expect(200)).body;
        expect(detail.planDraft).toMatchObject({ year: YEAR, inScope: true, assignee: { id: uid.k1 }, secondController: { id: uid.k2 } });

        // Dışa aktarım kontrolcüleri geri verir → verili şablon yeniden yüklendiğinde değişiklik çıkmaz.
        const exp = (await http().get(`/controls/planning/export/inventory?year=${YEAR}`).set(as('mgr')).expect(200)).body;
        expect(exp.find((x: any) => x.id === c.id)).toMatchObject({ assignee: 'k1@e2e.local', secondController: 'k2@e2e.local' });
        const again = (await run([{ 'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': c.controlId, 'Kontrol Tanımı': c.description, 'Birinci Kontrolcü': 'k1@e2e.local', 'İkinci Kontrolcü': 'k2@e2e.local' }], true).expect(201)).body;
        expect(again.rows[0].action).toBe('nochange');
    });

    it('kontrolcüsüz EKLE satırı yalnız envantere yazılır; GÜNCELLE ile tek kontrolcü verilirse diğeri korunur', async () => {
        const rows = [base('Değişiklik talepleri onaysız canlıya alınmaz.', { 'Kontrol Alanı': 'Değişiklik Yönetimi', 'Kontrol Alt Alanı': 'Uygulama değişiklikleri' })];
        await run(rows, false).expect(201);
        const c = await prisma.control.findFirstOrThrow({ where: { description: rows[0]['Kontrol Tanımı'] } });
        expect(await draftItem(c.id)).toBeNull();

        const first = (await run([{ 'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': c.controlId, 'Kontrol Tanımı': '', 'Birinci Kontrolcü': 'k3@e2e.local', 'İkinci Kontrolcü': 'k2@e2e.local' }], false).expect(201)).body;
        expect(first.result.written.planItems).toBe(1);
        expect(await draftItem(c.id)).toMatchObject({ inScope: true, assigneeId: uid.k3, secondControllerId: uid.k2, frequency: 'QUARTERLY' });

        await run([{ 'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': c.controlId, 'Kontrol Tanımı': '', 'Birinci Kontrolcü': 'k1@e2e.local' }], false).expect(201);
        expect(await draftItem(c.id)).toMatchObject({ assigneeId: uid.k1, secondControllerId: uid.k2 });
    });

    it('hatalı kontrolcüler satırda kritik hata olarak gösterilir, hiçbir şey yazılmaz', async () => {
        const before = await prisma.control.count();
        const rows = [
            base('Aynı kişi iki rolde.', { 'Birinci Kontrolcü': 'k4@e2e.local', 'İkinci Kontrolcü': 'k4@e2e.local' }),
            base('İzni olmayan kontrolcü.', { 'Birinci Kontrolcü': 'izleyici@e2e.local' }),
            base('Olmayan kullanıcı.', { 'İkinci Kontrolcü': 'yok@e2e.local' }),
        ];
        const pv = (await run(rows, true).expect(201)).body;
        expect(pv.summary.error).toBe(3);
        const msgs = JSON.stringify(pv.rows);
        for (const m of ['aynı kişi olamaz', 'test yürütme izni yok', 'Kullanıcı bulunamadı']) expect(msgs).toContain(m);
        expect((await run(rows, false, { mode: 'all' }).expect(400)).body.code).toBe('IMPORT_BLOCKED');
        expect(await prisma.control.count()).toBe(before);
    });

    it('plan onay sürecindeyken kontrolcülü satır reddedilir; kontrolcüsüz satır envantere yazılır', async () => {
        await prisma.annualPlanDraft.update({ where: { year: YEAR }, data: { status: 'PENDING_APPROVAL' } });
        try {
            const rows = [
                base('Onaydaki plana atama denemesi.', { 'Birinci Kontrolcü': 'k1@e2e.local' }),
                base('Onaydaki yılda yalnız envanter.', { 'Kontrol Alanı': 'BT Operasyonları', 'Kontrol Alt Alanı': 'İş zamanlama (batch)' }),
            ];
            const pv = (await run(rows, true).expect(201)).body;
            expect(pv.rows[0].action).toBe('error');
            expect(JSON.stringify(pv.rows[0].issues)).toContain('onay sürecinde');
            expect(pv.rows[1].action).toBe('add');
            const ap = (await run(rows, false, { mode: 'valid' }).expect(201)).body;
            expect(ap.result.written).toMatchObject({ created: 1, planItems: 0 });
        } finally {
            await prisma.annualPlanDraft.update({ where: { year: YEAR }, data: { status: 'OPEN' } });
        }
    });

    it('eski şablondaki Geçerlilik sütunları hata vermeden yok sayılır', async () => {
        const c = await prisma.control.findFirstOrThrow({ where: { description: 'Değişiklik talepleri onaysız canlıya alınmaz.' } });
        const inv = (await run([{ 'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': c.controlId, 'Kontrol Tanımı': '', 'Geçerlilik Başlangıcı': '01.07.2031', 'Geçerlilik Bitişi': '31.12.2031' }], true).expect(201)).body;
        expect(inv.templateIssues).toEqual([]);
        expect(inv.rows[0].action).toBe('nochange');
        const plan = (await http().post('/controls/planning/import').set(as('mgr')).send({
            kind: 'ANNUAL_PLAN', year: YEAR, fileName: 'plan.xlsx', fileHash: 'h-plan', dryRun: true,
            rows: [{ 'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': c.controlId, 'Geçerlilik Başlangıcı': '01.07.2031', 'Geçerlilik Bitişi': '31.12.2031' }],
        }).expect(201)).body;
        expect(plan.templateIssues).toEqual([]);
        expect(JSON.stringify(plan.rows)).not.toContain('plannedStartDate');
    });
});
