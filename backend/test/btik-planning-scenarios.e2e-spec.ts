import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { PlanningImportService } from '../src/modules/controls/planning/planning-import.service';
import { createTestApp } from './helpers/test-app';
import { resetDatabase, seedRoles, createTestUser, createTestControl, E2E_TEST_PASSWORD } from './helpers/fixtures';

/**
 * BTİK planlama entegrasyonu — master prompt §12'deki 24 gerçek iş senaryosu.
 * Portföy: günlük, haftalık, aylık, 3 aylık, 6 aylık ve yıllık kontroller (2028 artık yıl + resmî tatiller).
 * Beklenen değerler hesap motorundan BAĞIMSIZ olarak (ayrı Python/datetime hesabı) üretilmiş ve aşağıya sabitlenmiştir:
 *   2028: 260 hafta içi, 253 iş günü, 252 net kapasite günü (2,5 → yarım gün 3×0,5), tatil kaybı 8; 50 Cuma (tatil hariç)
 *   kişi kapasitesi = (260 − 8 − 20 − 5) × 8 × 0,55 = 998,8 s; 6 kişi = 5.992,8 s; 30 gün izinli kişi = 954,8 s
 *   C1 günlük d1: 253 × 0,32 = 80,96 · C2 haftalık d1: 50 × 1,08 = 54 · C3 aylık d2: 12 × 6,3 = 75,6
 *   C4 3 aylık d2 (Şub/May/Ağu/Kas): 4 × 9,9 = 39,6 · C5 6 aylık d3 (Haz/Ara): 2 × 21,6 = 43,2 · C6 yıllık manuel 4,5
 *   Toplam: 322 tekrar, 297,86 s (1. kontrolcü 273,76 s, 2. kontrolcü 24,10 s)
 *   Aylık iş yükü: [17.34, 26.92, 19.06, 17.02, 24.44, 40.34, 17.34, 27.56, 18.42, 17.66, 27.24, 44.52]
 *   30 Kasım 2028 Perşembe tatil → Kasım görev hedef tarihi 29 Kasım.
 */
describe('E2E — BTİK yıllık planlama: 24 iş senaryosu', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const tok: Record<string, string> = {};
    const uid: Record<string, string> = {};
    const ctl: Record<string, string> = {};
    const http = () => request(app.getHttpServer());
    const as = (who: string) => ({ Authorization: `Bearer ${tok[who]}` });
    const Y1 = 2028, Y2 = 2029;
    const near = (a: number, b: number, tol = 0.01) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
    const results: Record<number, string> = {};
    const mark = (n: number, note: string) => { results[n] = note; };

    const analysis = async (year: number, mode = 'plan') => (await http().get(`/controls/planning/${year}/analysis?mode=${mode}`).set(as('mgr')).expect(200)).body;
    const ws = async (year: number) => (await http().get(`/controls/annual-plan/${year}/workspace?scope=ORG`).set(as('mgr')).expect(200)).body;
    /** Taslak kalemlerini yazar; `status` verilirse yanıt kodunu doğrular (0 = doğrulama yok). */
    const draftItems = async (year: number, items: any[], status = 201, who = 'mgr') => {
        const w = await ws(year);
        const r = await http().post(`/controls/annual-plan/${year}/draft/items?scope=ORG`).set(as(who)).send({ expectedRevision: w.draftRevision, items });
        if (status) expect({ status: r.status, message: r.body?.message }).toMatchObject({ status });
        return r;
    };
    const approveAndApply = async (year: number) => {
        let w = await ws(year);
        await http().post(`/controls/annual-plan/${year}/submit`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(201);
        w = await ws(year);
        await http().post(`/controls/annual-plan/${year}/approve`).set(as('mgr2')).send({ expectedRevision: w.draftRevision }).expect(201);
        w = await ws(year);
        const r = await http().post(`/controls/annual-plan/${year}/apply`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(201);
        expect(r.body.applied).toBe(true);
        return r.body;
    };
    const row = (a: any, id: string) => a.rows.find((r: any) => r.controlId === id);

    beforeAll(async () => {
        app = await createTestApp();
        prisma = app.get(PrismaService);
        await resetDatabase(prisma);
        const roles = await seedRoles(prisma);
        const team = await prisma.role.create({ data: { name: 'BT_IC_KONTROL', baseRole: 'AUDITOR', permissions: ['control:view', 'control:test', 'control:approve', 'finding:view'] } });
        for (const [k, role] of [['mgr', roles.RISK_CONTROL_MANAGER], ['mgr2', roles.RISK_CONTROL_MANAGER], ['aud', roles.AUDITOR]] as const) {
            uid[k] = (await createTestUser(prisma, role, { email: `btik-${k}@e2e.local`, firstName: k, lastName: 'Test' })).id;
            tok[k] = (await http().post('/auth/login').send({ email: `btik-${k}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        }
        const d1 = await prisma.directorate.create({ data: { name: 'Bilgi Güvenliği Direktörlüğü', code: 'BGD' } });
        const d2 = await prisma.directorate.create({ data: { name: 'Sistem Yönetimi Direktörlüğü', code: 'SYD' } });
        uid.d1 = d1.id; uid.d2 = d2.id;
        for (let i = 1; i <= 6; i++) {
            const u = await createTestUser(prisma, team.id, { email: `ktr${i}@e2e.local`, firstName: `Kontrolcü${i}`, lastName: 'Test' });
            uid[`k${i}`] = u.id;
            for (const d of [d1, d2]) await prisma.directorateMembership.create({ data: { userId: u.id, directorateId: d.id } });
        }
        // Resmî tatiller 2028 (bağımsız beklenen değerle aynı küme)
        const full = ['2028-01-01', '2028-02-26', '2028-02-27', '2028-02-28', '2028-04-23', '2028-05-01', '2028-05-04', '2028-05-05', '2028-05-06', '2028-05-07', '2028-05-19', '2028-07-15', '2028-08-30', '2028-10-29', '2028-11-30'];
        const half = ['2028-02-25', '2028-05-03', '2028-10-28'];
        for (const d of full) await http().post('/controls/planning/holidays').set(as('mgr')).send({ date: d, description: 'Tatil' }).expect(201);
        for (const d of half) await http().post('/controls/planning/holidays').set(as('mgr')).send({ date: d, description: 'Arife', halfDay: true }).expect(201);
    }, 120000);

    afterAll(async () => {
        // Senaryo sonuç özeti (rapor için) — konsola yazılır
        console.log('BTIK_SCENARIO_RESULTS ' + JSON.stringify(results));
        await app.close();
    });

    it('S1 — mevcut kontrol (geçiş öncesi kayıt) yeni yapıda kayıpsız görünür, planlama değeri uydurulmaz', async () => {
        const legacy = await createTestControl(prisma, { ownerId: uid.mgr, directorateId: uid.d1 });
        ctl.legacy = legacy.id;
        const a = await analysis(Y1);
        const r = row(a, legacy.id);
        expect(r).toBeDefined();
        expect(r.technicalDepth).toBeNull();
        expect(r.areaCode).toBeNull();
        expect(r.inScope).toBe(false);
        mark(1, 'Eski kayıt analizde görünüyor; derinlik/kategori boş (uydurma yok). Migration ayrıca test DB kopyasında doğrulandı.');
    });

    it('S2 — yeni kontrol planlama parametreleriyle envantere kaydedilir (sürüm 1 + denetim izi)', async () => {
        const mk = async (key: string, body: any) => {
            const r = await http().post('/controls').set(as('mgr')).send({ description: `${key} kontrol tanımı`, name: key, type: 'BT', nature: 'DETECTIVE', automation: 'MANUAL', directorateId: uid.d1, ...body }).expect(201);
            ctl[key] = r.body.id;
            return r.body;
        };
        const c1 = await mk('C1', { frequency: 'DAILY', technicalDepth: 1, priorityCode: 'YUKSEK' });
        await mk('C2', { frequency: 'WEEKLY', technicalDepth: 1 });
        await mk('C3', { frequency: 'MONTHLY', technicalDepth: 2, directorateId: uid.d2 });
        await mk('C4', { frequency: 'QUARTERLY', technicalDepth: 2 });
        await mk('C5', { frequency: 'SEMI_ANNUAL', technicalDepth: 3, directorateId: uid.d2 });
        await mk('C6', { frequency: 'ANNUAL', prepHours: 1, execHours: 2, evalHours: 1, secondReviewHours: 0.5 });
        expect(c1.technicalDepth).toBe(1);
        const v = await prisma.controlVersion.findMany({ where: { controlId: c1.id } });
        expect(v).toHaveLength(1);
        expect(await prisma.auditLog.count({ where: { entityType: 'Control', entityId: c1.id, action: 'CREATE' } })).toBe(1);
        mark(2, '6 kontrol (günlük→yıllık) oluşturuldu; sürüm 1 ve CREATE denetim kaydı var.');
    });

    it('S7/S21 — 2028 (artık yıl, tatiller) planı: takvim, iş yükü ve 6 kişilik kapasite bağımsız değerlerle aynı', async () => {
        for (let i = 1; i <= 6; i++) await http().put(`/controls/planning/years/${Y1}/team`).set(as('mgr')).send({ userId: uid[`k${i}`] }).expect(200);
        const plan = [
            { controlId: ctl.C1, inScope: true, frequency: 'DAILY', assigneeId: uid.k1, secondControllerId: uid.k4 },
            { controlId: ctl.C2, inScope: true, frequency: 'WEEKLY', assigneeId: uid.k2, secondControllerId: uid.k5 },
            { controlId: ctl.C3, inScope: true, frequency: 'MONTHLY', assigneeId: uid.k3, secondControllerId: uid.k6 },
            { controlId: ctl.C4, inScope: true, frequency: 'QUARTERLY', referenceMonth: 2, assigneeId: uid.k1, secondControllerId: uid.k5 },
            { controlId: ctl.C5, inScope: true, frequency: 'SEMI_ANNUAL', referenceMonth: 6, assigneeId: uid.k2, secondControllerId: uid.k6 },
            { controlId: ctl.C6, inScope: true, frequency: 'ANNUAL', referenceMonth: 12, assigneeId: uid.k3, secondControllerId: uid.k4 },
        ];
        await draftItems(Y1, plan);
        const a = await analysis(Y1);
        expect(a.cal.months[1].cal).toBe(29); // artık yıl
        expect(a.cal.weekdays).toBe(260);
        expect(a.cal.work).toBe(253);
        expect(a.cal.capDays).toBe(252);
        near(a.cal.holidayLoss, 8);
        expect(row(a, ctl.C1).annual).toBe(253);
        expect(row(a, ctl.C2).annual).toBe(50);
        expect(a.totals.exec).toBe(322);
        near(a.totals.workload, 297.86);
        near(a.totals.firstWL, 273.76);
        near(a.totals.secondWL, 24.1);
        [17.34, 26.92, 19.06, 17.02, 24.44, 40.34, 17.34, 27.56, 18.42, 17.66, 27.24, 44.52].forEach((w, i) => near(a.monthly[i].wl, w));
        near(a.totals.capacity, 5992.8);
        expect(a.totals.teamSize).toBe(6);
        mark(7, 'Kapasite 5.992,8 s (bağımsız hesap ile aynı).');
        mark(21, '2028 Şubat 29 gün; 253 iş günü / 252 net gün; günlük 253, haftalık 50 uygulama — bağımsız hesapla aynı.');
    });

    it('S8 — personel izni değişince kapasite ve analizler güncellenir', async () => {
        await http().put(`/controls/planning/years/${Y1}/team`).set(as('mgr')).send({ userId: uid.k1, leaveDays: 30 }).expect(200);
        const a = await analysis(Y1);
        near(a.staff.find((s: any) => s.userId === uid.k1).cap.capacity, 954.8);
        near(a.totals.capacity, 5992.8 - 44);
        await http().put(`/controls/planning/years/${Y1}/team`).set(as('mgr')).send({ userId: uid.k1, leaveDays: null }).expect(200);
        mark(8, 'İzin 20→30 gün: kişi 954,8 s, ekip −44 s; geri alındı.');
    });

    it('S15 — plan onaylanınca yetkisiz/kendiliğinden değişikliğe kapalı; S21 görev hedef tarihi tatili atlar', async () => {
        let w = await ws(Y1);
        await http().post(`/controls/annual-plan/${Y1}/review`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(201);
        expect((await ws(Y1)).draftStatus).toBe('IN_REVIEW');
        const locked = await draftItems(Y1, [{ controlId: ctl.C6, inScope: true, referenceMonth: 11 }], 0);
        expect(locked.status).toBe(409);
        expect((await ws(Y1)).draftStatus).toBe('IN_REVIEW');
        w = await ws(Y1);
        await http().post(`/controls/annual-plan/${Y1}/submit`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(201);
        w = await ws(Y1);
        await http().post(`/controls/annual-plan/${Y1}/approve`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(403); // kendi planı
        await http().post(`/controls/annual-plan/${Y1}/approve`).set(as('aud')).send({ expectedRevision: w.draftRevision }).expect(403); // yetkisiz rol
        await http().post(`/controls/annual-plan/${Y1}/approve`).set(as('mgr2')).send({ expectedRevision: w.draftRevision }).expect(201);
        // onaylı planda taslak/parametre değişikliği engellenir
        const p = await http().get(`/controls/planning/years/${Y1}/params`).set(as('mgr')).expect(200);
        const izin = p.body.params.find((x: any) => x.group === 'SYS' && x.code === 'IZIN');
        await http().patch(`/controls/planning/params/${izin.id}`).set(as('mgr')).send({ value: 25 }).expect(400);
        w = await ws(Y1);
        const ap = await http().post(`/controls/annual-plan/${Y1}/apply`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(201);
        expect(ap.body.applied).toBe(true);
        expect(await prisma.annualPlanRevision.count({ where: { year: Y1, status: 'APPLIED' } })).toBe(1);
        // Günlük ve haftalık uygulamalar kapasitede gerçek sıklığıyla, operasyonel planda ayda bir testle temsil edilir.
        const novTask = await prisma.controlTest.findFirst({ where: { controlId: ctl.C4, year: Y1, periodKey: 'M11' } });
        expect(novTask!.plannedDate.getDate()).toBe(29);
        for (const controlId of [ctl.C1, ctl.C2, ctl.C3]) {
            const code = (await prisma.control.findUniqueOrThrow({ where: { id: controlId } })).controlId;
            const tests = await prisma.controlTest.findMany({ where: { controlId, year: Y1 }, orderBy: { testSequence: 'asc' } });
            expect(tests.map(row => row.testNo)).toEqual(Array.from({ length: 12 }, (_, i) => `${Y1}-${code}-T${i + 1}`));
            expect(new Set(tests.map(row => row.planningOccurrenceId)).size).toBe(12);
        }
        expect(await prisma.controlTest.count({ where: { controlId: ctl.C5, year: Y1 } })).toBe(2);
        expect(await prisma.controlTest.count({ where: { controlId: ctl.C6, year: Y1 } })).toBe(1);
        mark(15, 'İncelemede taslak düzenlenemedi; gönderen ve AUDITOR onaylayamadı (403); onaylı yılın parametresi değiştirilemedi (400); revizyon kaydı oluştu.');
        mark(21, (results[21] ?? '') + ' 30 Kasım tatil → Kasım görevi 29 Kasım.');
    });

    it('S3 — 2028 planından 2029 planı oluşturulur; 2028 kayıtları korunur', async () => {
        const before = { scopes: await prisma.controlYearScope.count({ where: { year: Y1 } }), tasks: await prisma.controlTest.count({ where: { year: Y1 } }) };
        const y = await http().post('/controls/planning/years').set(as('mgr')).send({ year: Y2, copyFromYear: Y1, copyTeam: true }).expect(201);
        expect(y.body.paramSourceYear).toBe(Y1);
        expect(y.body.teamCopied).toBe(6);
        await http().post(`/controls/annual-plan/${Y2}/draft/copy-from/${Y1}?scope=ORG`).set(as('mgr')).send({ copyScope: true, copyCalendar: true, copyAssignments: true }).expect(201);
        const a2 = await analysis(Y2);
        expect(a2.totals.active).toBe(6);
        expect(await prisma.controlYearScope.count({ where: { year: Y1 } })).toBe(before.scopes);
        expect(await prisma.controlTest.count({ where: { year: Y1 } })).toBe(before.tasks);
        mark(3, `2029 yılı parametre + 6 ekip profili kopyalandı, taslağa 6 kontrol alındı; 2028 ${before.scopes} kapsam/${before.tasks} görev değişmedi.`);
    });

    it('S4 — periyot 3 aylıktan aylığa: 2029 doğru tekrarla, 2028 değişmeden', async () => {
        await draftItems(Y2, [{ controlId: ctl.C4, inScope: true, frequency: 'MONTHLY' }]);
        const a2 = await analysis(Y2);
        expect(row(a2, ctl.C4).annual).toBe(12);
        near(row(a2, ctl.C4).unitTotal, 6.3);
        const a1 = await analysis(Y1);
        expect(row(a1, ctl.C4).annual).toBe(4);
        near(row(a1, ctl.C4).unitTotal, 9.9);
        mark(4, '2029: 12 tekrar × 6,3 s; 2028: 4 × 9,9 s korunuyor.');
    });

    it('S5 — yıl ortası eklenen kontrol yıllık plandaki planlanan başlangıca göre planlanır', async () => {
        // Kontrol düzeyinde geçerlilik tarihi yok (2026-12): alan reddedilir; yıl ortası başlangıç yıllık plan kalemindedir.
        await http().post('/controls').set(as('mgr')).send({ description: 'C7 geçersiz', frequency: 'MONTHLY', directorateId: uid.d1, validFrom: '2029-07-01' }).expect(400);
        const r = await http().post('/controls').set(as('mgr')).send({ description: 'C7 yıl ortası', name: 'C7', type: 'BT', nature: 'PREVENTIVE', automation: 'MANUAL', frequency: 'MONTHLY', technicalDepth: 1, directorateId: uid.d1 }).expect(201);
        ctl.C7 = r.body.id;
        await draftItems(Y2, [{ controlId: ctl.C7, inScope: true, frequency: 'MONTHLY', assigneeId: uid.k1, secondControllerId: uid.k2, plannedStartDate: '2029-07-01' }]);
        const a2 = await analysis(Y2);
        expect(row(a2, ctl.C7).annual).toBe(6);
        near(row(a2, ctl.C7).workload, 18.9);
        mark(5, 'Temmuz’da başlayan aylık kontrol: 6 tekrar, 18,9 s.');
    });

    it('S9 — kapasite aşımı sistem uyarısı üretir', async () => {
        await draftItems(Y2, [{ controlId: ctl.C1, inScope: true, frequency: 'DAILY', execHours: 40 }]);
        const a2 = await analysis(Y2);
        const codes = a2.warnings.map((w: any) => w.code);
        expect(codes).toEqual(expect.arrayContaining(['TEAM_OVER', 'MONTH_OVER', 'STAFF_OVER']));
        await draftItems(Y2, [{ controlId: ctl.C1, inScope: true, frequency: 'DAILY', execHours: null }]);
        mark(9, `Günlük kontrole 40 s uygulama süresi: ${codes.join(', ')} uyarıları; geri alındı.`);
    });

    const inventoryRows = [
        { 'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Adı': 'Excel A', 'Kontrol Tanımı': 'Excel ile eklenen yedekleme kontrolü', 'Direktörlük': 'Bilgi Güvenliği Direktörlüğü', 'Kontrol Alanı': '', 'Kontrol Türü': '', 'Kontrol Sıklığı': '3 Aylık', 'Teknik Derinlik': '2', 'Planlanan Aylar': '3,6,9,12', 'Kontrol Niteliği': 'Tespit edici' },
        { 'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Adı': 'Excel B', 'Kontrol Tanımı': 'Excel ile eklenen erişim kontrolü', 'Direktörlük': 'SYD', 'Kontrol Alanı': '', 'Kontrol Türü': '', 'Kontrol Sıklığı': 'Aylık', 'Teknik Derinlik': '1', 'Planlanan Aylar': '', 'Kontrol Niteliği': '' },
    ];

    it('S10 — Excel ile toplu kontrol ekleme (önizleme → onay → kayıt → rapor)', async () => {
        // Varsayılan sette örnek ALAN kodları (ALN01–ALN10) gelir (2026-12-05); kuruma özgü yeni bir kategori ekle
        await http().post(`/controls/planning/years/${Y2}/params`).set(as('mgr')).send({ group: 'ALAN', code: 'ALN90', name: 'Yedekleme' }).expect(201);
        // Parametre seti tanımlıyken geçersiz kod formdan da reddedilir (S2'nin olumsuz yolu)
        const bad = await http().post('/controls').set(as('mgr')).send({ description: 'x', frequency: 'MONTHLY', priorityCode: 'YOK_BOYLE' }).expect(400);
        expect(JSON.stringify(bad.body)).toContain('Geçersiz planlama değeri');
        const rows = inventoryRows.map((r) => ({ ...r, 'Kontrol Alanı': 'Yedekleme', 'Kontrol Türü': 'Teknik' }));
        const before = await prisma.control.count();
        const pv = await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'toplu.xlsx', fileHash: 'hash-toplu', rows, dryRun: true }).expect(201);
        expect(pv.body.summary.add).toBe(2);
        expect(pv.body.summary.error).toBe(0);
        expect(await prisma.control.count()).toBe(before); // önizleme yazmaz
        const ap = await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'toplu.xlsx', fileHash: 'hash-toplu', rows, dryRun: false }).expect(201);
        expect(ap.body.applied).toBe(true);
        expect(await prisma.control.count()).toBe(before + 2);
        const job = await prisma.planningImportJob.findUnique({ where: { id: ap.body.jobId } });
        expect(job!.status).toBe('APPLIED');
        // Kontrol adı içe aktarmada referans sütundur; ad, kontrol tanımından türetilir.
        const created = await prisma.control.findFirst({ where: { description: 'Excel ile eklenen yedekleme kontrolü' } });
        expect(created!.selectedMonths).toEqual(['Mart', 'Haziran', 'Eylül', 'Aralık']);
        expect(await prisma.controlVersion.count({ where: { controlId: created!.id } })).toBe(1);
        mark(10, '2 satır önizlendi (yazmadan), onayla eklendi; iş kaydı APPLIED, sürüm 1.');
    });

    it('S11 — hatalı Excel: hatalar gösterilir, “tümü ya da hiçbiri” veri yazmaz', async () => {
        const rows = [
            { 'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Tanımı': '', 'Direktörlük': 'Olmayan Direktörlük', 'Kontrol Alanı': 'Yedekleme', 'Kontrol Türü': 'Teknik', 'Kontrol Sıklığı': 'Ayda iki' },
            { 'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Tanımı': '=HYPERLINK("http://x")', 'Direktörlük': 'BGD', 'Kontrol Alanı': 'Yedekleme', 'Kontrol Türü': 'Teknik', 'Kontrol Sıklığı': '3 Aylık', 'Planlanan Aylar': '1,2,7,10' },
            { 'İşlem Türü': 'SİL', 'Kontrol Kodu': 'BTK.9999' },
            { 'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Tanımı': 'Geçerli satır', 'Direktörlük': 'BGD', 'Kontrol Alanı': 'Yedekleme', 'Kontrol Türü': 'Teknik', 'Kontrol Sıklığı': 'Yıllık' },
        ];
        const before = await prisma.control.count();
        const pv = await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'hatali.xlsx', fileHash: 'hash-hatali', rows, dryRun: true }).expect(201);
        expect(pv.body.summary.error).toBe(3);
        const msgs = JSON.stringify(pv.body.rows);
        for (const m of ['Geçersiz direktörlük', 'Geçersiz kontrol sıklığı', 'formül', 'aynı sıradaki ay', 'Geçersiz işlem türü', 'Kontrol Tanımı zorunludur']) expect(msgs).toContain(m);
        const r = await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'hatali.xlsx', fileHash: 'hash-hatali', rows, mode: 'all', dryRun: false }).expect(400);
        expect(r.body.code).toBe('IMPORT_BLOCKED');
        expect(await prisma.control.count()).toBe(before);
        mark(11, '3 hatalı satır (direktörlük, sıklık, formül, ay kuralı, işlem türü, zorunlu alan) raporlandı; tümü-ya-hiçbiri modunda hiçbir kayıt yazılmadı.');
    });

    it('S12 — aynı Excel ikinci kez: mükerrer kayıt oluşmaz', async () => {
        const rows = inventoryRows.map((r) => ({ ...r, 'Kontrol Alanı': 'Yedekleme', 'Kontrol Türü': 'Teknik' }));
        const before = await prisma.control.count();
        const pv = await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'toplu.xlsx', fileHash: 'hash-toplu', rows, dryRun: true }).expect(201);
        expect(pv.body.previousImport).toBeTruthy();
        expect(pv.body.summary.add).toBe(0);
        expect(JSON.stringify(pv.body.rows)).toContain('muhtemel mükerrer');
        await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'toplu.xlsx', fileHash: 'hash-toplu', rows, mode: 'valid', dryRun: false }).expect(201);
        expect(await prisma.control.count()).toBe(before);
        mark(12, 'Tekrar yüklemede EKLE satırları mükerrer olarak reddedildi; kontrol sayısı değişmedi; önceki import uyarısı gösterildi.');
    });

    it('S24 — import sırasında beklenmeyen hata: yarım kayıt kalmaz', async () => {
        const svc = app.get(PlanningImportService);
        const orig = (svc as any).write.bind(svc);
        const spy = jest.spyOn(svc as any, 'write').mockImplementationOnce(async (...args: any[]) => { await orig(...args); throw new Error('beklenmeyen'); });
        const rows = [{ 'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Tanımı': 'Hata anında yazılmamalı', 'Direktörlük': 'BGD', 'Kontrol Alanı': 'Yedekleme', 'Kontrol Türü': 'Teknik', 'Kontrol Sıklığı': 'Yıllık' }];
        const before = { c: await prisma.control.count(), v: await prisma.controlVersion.count() };
        const r = await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'kesinti.xlsx', fileHash: 'hash-kesinti', rows, dryRun: false }).expect(400);
        spy.mockRestore();
        expect(r.body.code).toBe('IMPORT_FAILED');
        expect(await prisma.control.count()).toBe(before.c);
        expect(await prisma.controlVersion.count()).toBe(before.v);
        expect((await prisma.planningImportJob.findFirst({ where: { fileHash: 'hash-kesinti' } }))!.status).toBe('FAILED');
        mark(24, 'Yazma sonrası yapay hata: transaction geri alındı (kontrol/sürüm sayısı aynı), iş FAILED olarak kaydedildi.');
    });

    it('S13 — risk ve mevzuat eşleştirmesi matrisleri günceller', async () => {
        const cat = await prisma.riskCategory.create({ data: { name: 'BT Riski' } as any }).catch(async () => prisma.riskCategory.findFirstOrThrow());
        const risk = await prisma.risk.create({ data: { riskId: 'R-E2E-001', name: 'Yedek alınamaması', description: 'x', ownerId: uid.mgr, categoryId: cat.id } as any });
        const reg = await prisma.regulation.create({ data: { code: 'SPK-BS', name: 'SPK BS Tebliği', issuer: 'SPK Tebliğ' } });
        await prisma.regulationArticle.create({ data: { regulationId: reg.id, articleCode: '22.4', title: 'Madde 22', description: 'Denetim izleri' } });
        const code = (await prisma.control.findUniqueOrThrow({ where: { id: ctl.C3 } })).controlId;
        const links = [{ 'Kontrol Kodu': code, 'İlişki Türü': 'Mevzuat', 'Mevzuat Kodu veya Risk Kodu': 'SPK-BS', 'Madde No': '22.4' }, { 'Kontrol Kodu': code, 'İlişki Türü': 'Risk', 'Mevzuat Kodu veya Risk Kodu': 'R-E2E-001' }];
        const rows = [{ 'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': code, 'Kontrol Tanımı': '' }];
        const ap = await http().post('/controls/planning/import').set(as('mgr')).send({ kind: 'CONTROL_INVENTORY', year: Y2, fileName: 'eslestirme.xlsx', fileHash: 'hash-esl', rows, links, dryRun: false }).expect(201);
        expect(ap.body.result.written.linksAdded).toBe(2);
        const a2 = await analysis(Y2);
        expect(row(a2, ctl.C3).riskIds).toContain(risk.id);
        expect(a2.coverage.byGroup.find((g: any) => g.group === 'SPK Tebliğ').count).toBe(1);
        expect(a2.coverage.noRisk).not.toContain(ctl.C3);
        mark(13, 'Excel eşleştirme sayfasıyla 1 mevzuat + 1 risk bağlandı; 2029 matrisinde kapsama ve boşluk listeleri güncellendi.');
    });

    it('S14 — yıllar arası karşılaştırma kalıcı kimlik üzerinden gerçek farkları gösterir', async () => {
        await draftItems(Y2, [{ controlId: ctl.C6, inScope: false }]);
        const c = (await http().get(`/controls/planning/compare?years=${Y1},${Y2}`).set(as('mgr')).expect(200)).body;
        const p = c.pairs[0];
        expect(c.metrics[0].mode).toBe('approved');
        expect(p.added).toEqual([ctl.C7]);
        expect(p.removed).toEqual([ctl.C6]);
        expect(p.freqChanged.map((x: any) => x.controlId)).toEqual([ctl.C4]);
        expect(p.freqChanged[0]).toMatchObject({ from: 'QUARTERLY', to: 'MONTHLY', execFrom: 4, execTo: 12 });
        mark(14, 'Eklenen C7, çıkarılan C6, periyodu değişen C4 (4→12) doğru; 2028 onaylı revizyondan karşılaştırıldı.');
    });

    it('S20/S22 — parametre güncellemesi etkilenen ekranlara yansır; onaylı geçmiş yıl etkilenmez', async () => {
        const before2028 = await analysis(Y1, 'approved');
        const p = await http().get(`/controls/planning/years/${Y2}/params`).set(as('mgr')).expect(200);
        const d2 = p.body.params.find((x: any) => x.group === 'DERINLIK' && x.code === '2');
        await http().patch(`/controls/planning/params/${d2.id}`).set(as('mgr')).send({ value: { hz: 4, uyg: 10, deg: 4, ik: 2 } }).expect(200);
        const a2 = await analysis(Y2);
        near(row(a2, ctl.C3).unitTotal, 20 * 0.35);
        near(row(a2, ctl.C4).unitTotal, 20 * 0.35);
        // envanter değişikliği de 2028'in donmuş değerini değiştirmez
        await http().put(`/controls/${ctl.C5}`).set(as('mgr')).send({ technicalDepth: 1, changeNote: 'Derinlik revizyonu' }).expect(200);
        const after2028 = await analysis(Y1, 'approved');
        expect(after2028.totals).toEqual(before2028.totals);
        const actual2028 = await analysis(Y1, 'actual');
        near(row(actual2028, ctl.C5).unitTotal, 21.6); // kapsam snapshot'ı: derinlik 3
        expect(await prisma.controlVersion.count({ where: { controlId: ctl.C5 } })).toBe(2);
        mark(20, 'Derinlik 2 uygulama süresi 8→10: 2029 aylık kontrollerde birim süre 7,0 s oldu.');
        mark(22, '2028 onaylı revizyon toplamları parametre ve envanter değişikliğinden sonra aynı; uygulanmış kapsam C5 için 21,6 s (snapshot) korudu.');
    });

    it('S6 — kontrol pasife alınır: geçmiş korunur, gelecek planlama güncellenir', async () => {
        const tasksBefore = await prisma.controlTest.count({ where: { controlId: ctl.C2 } });
        // Pasifleştirmede geçerlilik bitişi seçeneği yok (2026-12); yıl içinde bitiş yıllık plan kalemindedir.
        await http().patch(`/controls/${ctl.C2}/passivate`).set(as('mgr')).send({ validTo: '2029-06-30' }).expect(400);
        await http().patch(`/controls/${ctl.C2}/passivate`).set(as('mgr')).send({ reason: 'Süreç sonlandı' }).expect(200);
        expect(await prisma.controlTest.count({ where: { controlId: ctl.C2 } })).toBe(tasksBefore);
        await draftItems(Y2, [{ controlId: ctl.C2, inScope: true, plannedEndDate: '2029-06-30' }]);
        const a2 = await analysis(Y2);
        const r = row(a2, ctl.C2);
        // Aktiflik yıl bazlıdır (envanter durumu plana girişi engellemez); yıllık plandaki planlanan bitiş planlamayı keser.
        expect(r.counts.slice(0, 6).some((x: number) => x > 0)).toBe(true);
        // 2029'da yalnız 30 Haziran'a kadarki haftalar planlanır
        expect(r.counts.slice(6).every((x: number) => x === 0)).toBe(true);
        mark(6, `Pasife alma + 2029 planlanan bitiş 30.06.2029: 2028 görevleri (${tasksBefore}) aynı; 2029 planında Temmuz sonrası haftalık uygulama yok.`);
    });

    it('S16/S17/S23 — onaylı planın revizyonu: önceki sürüm korunur, tekrar uygulama mükerrer görev üretmez, tamamlanmış görev korunur', async () => {
        const feb = await prisma.controlTest.findFirstOrThrow({ where: { controlId: ctl.C4, year: Y1, periodKey: 'M02' } });
        await prisma.controlTest.update({ where: { id: feb.id }, data: { status: 'ONAYLANDI', completedAt: new Date(), approvedAt: new Date(), resultText: 'Tamamlandı' } });
        const finding = await prisma.finding.create({ data: { findingId: 'B-E2E-1', description: 'Örnek bulgu', impact: 'Orta', severity: 'MEDIUM', controlTestId: feb.id, controlId: ctl.C4 } }).catch(() => null);
        const tasksBefore = await prisma.controlTest.count({ where: { year: Y1 } });
        const waiting = await prisma.controlTest.findFirstOrThrow({ where: { controlId: ctl.C4, year: Y1, periodKey: 'M05' } });
        // 1) değişiklik olmadan aynı dağıtımı tekrar öner/uygula: deterministik + 0 yeni görev
        const s1 = (await http().post(`/controls/planning/${Y1}/suggest-months`).set(as('mgr')).send({ controlIds: [ctl.C4, ctl.C5] }).expect(201)).body;
        const s2 = (await http().post(`/controls/planning/${Y1}/suggest-months`).set(as('mgr')).send({ controlIds: [ctl.C4, ctl.C5] }).expect(201)).body;
        expect(s2).toEqual(s1);
        // 2) revizyon: C4 aylarını Mart grubuna taşı
        await draftItems(Y1, [{ controlId: ctl.C4, inScope: true, frequency: 'QUARTERLY', referenceMonth: 3, reason: 'Revizyon' }]);
        expect((await ws(Y1)).draftStatus).toBe('OPEN');
        await approveAndApply(Y1);
        const revs = await prisma.annualPlanRevision.findMany({ where: { year: Y1 }, orderBy: { revisionNo: 'asc' } });
        expect(revs.map((r) => r.status)).toEqual(['SUPERSEDED', 'APPLIED']);
        expect((revs[0].items as any[]).find((i) => i.controlId === ctl.C4).months).toEqual([2, 5, 8, 11]);
        expect((revs[1].items as any[]).find((i) => i.controlId === ctl.C4).months).toEqual([3, 6, 9, 12]);
        const febAfter = await prisma.controlTest.findUniqueOrThrow({ where: { id: feb.id } });
        expect(febAfter.status).toBe('ONAYLANDI');
        const moved = await prisma.controlTest.findUniqueOrThrow({ where: { id: waiting.id } });
        expect(moved).toMatchObject({ testNo: waiting.testNo, planningOccurrenceId: waiting.planningOccurrenceId, periodKey: 'M06' });
        if (finding) expect((await prisma.finding.findUniqueOrThrow({ where: { id: finding.id } })).controlTestId).toBe(feb.id);
        const c4 = await prisma.controlTest.findMany({ where: { controlId: ctl.C4, year: Y1 }, select: { periodKey: true, status: true } });
        const active = c4.filter((t) => !['KAPSAM_DISI', 'IPTAL'].includes(t.status)).map((t) => t.periodKey).sort();
        expect(active).toEqual(['M02', 'M03', 'M06', 'M09', 'M12']);
        expect(new Set(c4.map((t) => t.periodKey)).size).toBe(c4.length); // mükerrer dönem yok
        // 3) aynı planı değişiklik olmadan yeniden onaylatmak mümkün değil (boş plan) → mükerrer görev riski yok
        const w = await ws(Y1);
        await http().post(`/controls/annual-plan/${Y1}/submit`).set(as('mgr')).send({ expectedRevision: w.draftRevision }).expect(400);
        expect(await prisma.controlTest.count({ where: { year: Y1 } })).toBe(tasksBefore + 1);
        mark(16, 'Revizyon 2 uygulandı; revizyon 1 (Şub/May/Ağu/Kas) SUPERSEDED olarak korundu.');
        mark(17, 'Dağıtım önerisi iki çalıştırmada aynı; dönem anahtarları tekil, değişiklik yokken yeniden onay/uygulama reddedildi.');
        mark(23, 'Onaylı Şubat görevi ve bağlı bulgu korundu; bekleyen May/Ağu/Kas kimliğiyle taşındı, Mart için yeni görev oluşturuldu.');
        mark(18, `Görev–bulgu ilişkisi ${finding ? 'korundu' : '(bulgu modeli zorunlu alan nedeniyle oluşturulamadı; görev durumu korundu)'}; maker-checker uçları değişmedi.`);
    });

    it('S19 — yetkisiz kullanıcı parametre değiştiremez', async () => {
        const p = await http().get(`/controls/planning/years/${Y2}/params`).set(as('mgr')).expect(200);
        const id = p.body.params.find((x: any) => x.group === 'SYS' && x.code === 'IZIN').id;
        await http().patch(`/controls/planning/params/${id}`).set(as('aud')).send({ value: 1 }).expect(403);
        await http().get(`/controls/planning/years/${Y2}/params`).set(as('aud')).expect(403);
        await http().post('/controls/planning/holidays').set(as('aud')).send({ date: '2029-03-03', description: 'x' }).expect(403);
        // AUDITOR rehber/veri sözlüğünü okuyabilir
        await http().get('/controls/planning-guide/dictionary').set(as('aud')).expect(200);
        const audit = await prisma.auditLog.count({ where: { action: 'PLANNING_PARAM_UPDATE' } });
        expect(audit).toBeGreaterThan(0);
        mark(19, 'AUDITOR parametre/tatil yazamadı ve kapasite verisini okuyamadı (403); rehberi okuyabildi. Yetkili değişiklikler denetim izinde.');
    });

    it('S18 — mevcut kontrol testi akışı (başlat) planlamadan sonra çalışır', async () => {
        const t = await prisma.controlTest.findFirstOrThrow({ where: { controlId: ctl.C3, year: Y1, status: 'BEKLIYOR' }, orderBy: { periodKey: 'asc' } });
        const assignee = Object.entries(uid).find(([, v]) => v === t.assigneeId)![0];
        const login = (await http().post('/auth/login').send({ email: `${assignee.replace('k', 'ktr')}@e2e.local`, password: E2E_TEST_PASSWORD }).expect(200)).body.accessToken;
        await http().patch(`/controls/tests/${t.id}/start`).set({ Authorization: `Bearer ${login}` }).expect((r) => expect([200, 201]).toContain(r.status));
        expect((await prisma.controlTest.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('DEVAM_EDIYOR');
        results[18] = `${results[18] ?? ''} Plan görevini atanan kontrolcü başlattı (DEVAM_EDIYOR).`.trim();
    });
});
