/**
 * Hesap doğruluğu: entegre motor, kaynak HTML uygulamasının 2027 Excel çalışma kitabıyla mutabık
 * değerlerini (btik-excel-expected.json — Excel/LibreOffice'te bağımsız hesaplanmış) aynen üretmeli.
 * Ek olarak elle hesaplanmış küçük senaryolar (artık yıl, tatil, yıl ortası, 2/4 aylık) doğrulanır.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
    calendar, compute, defaultMonths, freqInfo, itemCalc, paramIndex, PlanItemInput, PlanningInput, previousWorkDay,
    scenario, staffCapacity, suggestAssignments, suggestMonths, validateMonths,
} from './planning-calc';

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__/btik-calc-fixture.json'), 'utf8'));
const EXP = JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__/btik-excel-expected.json'), 'utf8'));

function inputFor(year: number): PlanningInput {
    const items: PlanItemInput[] = FX.items.filter((x: any) => x.year === year).map((x: any) => ({
        controlId: x.controlId, code: x.controlNo, name: x.controlNo, active: x.active, frequency: x.frequency, months: x.months,
        gmyId: x.gmy, directorateId: x.dir, orgUnitId: x.birim, areaCode: x.areaCode, subAreaCode: x.subAreaCode, kindCode: x.kindCode, nature: x.nature,
        methodCode: x.methodCode, priorityCode: x.priorityCode, technicalDepth: x.technicalDepth, prepHours: x.prepHours, execHours: x.execHours,
        evalHours: x.evalHours, secondReviewHours: x.secondReviewHours, secondReviewRequired: x.secondReviewRequired, assigneeId: x.assignee,
        secondControllerId: x.secondController, automationPotential: x.automationPotential, automationType: x.automationType, automationDetail: x.automationDetail,
        optimizationGroupId: x.optGroup, hasMehaz: x.hasMehaz, regulationArticleIds: x.regulationIds,
    }));
    return {
        year, params: FX.params, holidays: FX.holidays, items,
        // Kaynak uygulamada personel yıl bağımsız; her iki yılda aynı ekip
        team: FX.staff.map((s: any) => ({ userId: s.id, name: s.code, isActive: s.isActive, areaCodes: s.areaCodes, dailyHours: s.dailyHours, leaveDays: s.leaveDays,
            trainingDays: s.trainingDays, meetingRate: s.meetingRate, adminRate: s.adminRate, otherRate: s.otherRate, reserveRate: s.reserveRate })),
        optGroups: FX.optGroups.map((o: any) => ({ id: o.code, code: o.code, name: o.name, synergyRate: o.synergyRate, isActive: o.isActive })),
        articles: FX.regulations.map((r: any) => ({ id: r.id, regulationId: r.name, regulationName: r.name, group: r.group, articleCode: r.subArticle })),
    };
}

const close = (got: number, exp: number, tol = 0.05) => expect(Math.abs(got - exp)).toBeLessThanOrEqual(tol);

describe('PlanningCalc — 2027 Excel mutabakatı (kaynak uygulamanın test 14\'ü)', () => {
    const res = compute(inputFor(2027));

    it('toplamlar', () => {
        expect(res.totals.active).toBe(EXP.controls);
        expect(res.totals.exec).toBe(EXP.exec);
        close(res.totals.workload, EXP.workload);
        close(res.totals.firstWL, EXP.first);
        close(res.totals.secondWL, EXP.second);
        close(res.totals.capacity, EXP.capacity);
        expect(res.cal.capDays).toBe(EXP.capDays);
    });

    it('aylık uygulama, iş yükü ve kapasite', () => {
        res.monthly.forEach((m, i) => {
            expect(m.exec).toBe(EXP.monthExec[i]);
            close(m.wl, EXP.monthWL[i]);
            close(m.cap, EXP.monthCap[i]);
        });
    });

    it('kişi bazlı toplam yük (personel kodu sırası)', () => {
        const byCode = [...res.staff].sort((a, b) => a.name.localeCompare(b.name));
        byCode.forEach((o, i) => close(o.total, EXP.staff[i]));
    });

    it('otomasyon kazanımı ve öncelik', () => {
        close(res.autoSum.gross, EXP.autoGross);
        close(res.autoSum.net1, EXP.autoNet1);
        expect((res.autoSum.byPriority['1-Öncelikli'] || {}).count || 0).toBe(EXP.pri1);
        close(res.autoSum.scenarioSaving * EXP.real, EXP.scenC);
    });

    it('senaryolar ana veriyi değiştirmeden hesaplanır', () => {
        const input = inputFor(2027);
        const before = JSON.stringify(input);
        const scA = scenario(input, { monthRule: 'Dönem Sonu' });
        close(scA.monthly[11].util, EXP.scenADec, 0.005);
        const scD = scenario(input, { teamSize: 5, DIGER: 0.25 });
        close(scD.capacity, EXP.scenDCap);
        expect(JSON.stringify(input)).toBe(before);
    });

    it('API DTO\'sunun açıkça undefined bıraktığı alanlar varsayılanı ezmez (sıklık değişikliği → 500 olmamalı)', () => {
        const input = inputFor(2027);
        const id = input.items.find((x) => x.active && x.frequency === 'QUARTERLY')!.controlId;
        // ValidationPipe + @Transform: gönderilmeyen monthOverrides/extraControls anahtarı undefined değerle gelir.
        const sc = scenario(input, { freqOverrides: { [id]: 'MONTHLY' }, monthOverrides: undefined, extraControls: undefined, teamSize: undefined } as any);
        const baseExec = compute(input).totals.exec;
        expect(sc.base.totals.exec).toBe(baseExec + 8); // 3 aylık (4) → aylık (12)
        expect(() => scenario(input, { freqOverrides: undefined, monthOverrides: undefined } as any)).not.toThrow();
    });

    it('senaryo kişi tablosu senaryodaki ekip büyüklüğünü yansıtır; kişi yükleri toplamı net iş yüküne eşittir', () => {
        const input = inputFor(2027);
        const cur = scenario(input, {});
        expect(cur.staff.length).toBe(cur.team);
        close(cur.staff.reduce((a, s) => a + s.wl, 0), cur.net, 0.5);

        const small = scenario(input, { teamSize: 4 });
        expect(small.staff).toHaveLength(4);
        close(small.staff.reduce((a, s) => a + s.wl, 0), small.net, 0.5);
        expect(small.staff.every((s) => !s.virtual)).toBe(true);

        const big = scenario(input, { teamSize: cur.team + 2 });
        expect(big.staff).toHaveLength(cur.team + 2);
        expect(big.staff.filter((s) => s.virtual).map((s) => s.name)).toEqual(['Ek personel 1', 'Ek personel 2']);
        close(big.staff.reduce((a, s) => a + s.wl, 0), big.net, 0.5);
        big.staff.forEach((s) => close(s.util, s.wl / big.perPerson, 0.0001));
    });

    it('atama önerisi yalnız uygun kişileri önerir; uygun aday yoksa mevcut atamaya dokunmaz', () => {
        const res = compute(inputFor(2027));
        const staffIds = res.staff.filter((o) => o.teamMember && o.isActive !== false).map((o) => o.userId);
        expect(staffIds.length).toBeGreaterThan(2);
        const banned = staffIds[0];
        // Kayıt kapsamı: banned kişi hiçbir kontrolde atanamaz
        const out = suggestAssignments(res, 'all', (userId) => userId !== banned);
        expect(out.length).toBeGreaterThan(0);
        expect(out.some((x) => x.assigneeId === banned || x.secondControllerId === banned)).toBe(false);
        // Hiç uygun aday yoksa öneri mevcut atamayı korur (silmez)
        const none = suggestAssignments(res, 'all', () => false);
        const byId = new Map(res.rows.map((r) => [r.item.controlId, r.item]));
        expect(none.every((x) => x.assigneeId === (byId.get(x.controlId)!.assigneeId ?? null))).toBe(true);
    });

    it('mevzuat kapsamı', () => {
        expect(res.coverage.regulationLinks).toBe(EXP.regRows);
        expect(res.coverage.byGroup.find((g) => g.group === 'SPK Tebliğ')!.count).toBe(EXP.spk);
    });

    it('2026 (arşiv) yılı', () => {
        const r26 = compute(inputFor(2026));
        expect(r26.totals.exec).toBe(EXP.exec26);
        close(r26.totals.workload, EXP.wl26);
    });

    it('deterministik — aynı girdi aynı sonuç', () => {
        const a = compute(inputFor(2027));
        const b = compute(inputFor(2027));
        expect(a.totals).toEqual(b.totals);
        expect(a.monthly).toEqual(b.monthly);
    });
});

describe('PlanningCalc — elle hesaplanmış takvim ve sıklık senaryoları', () => {
    const PI = paramIndex(FX.params);
    const H2027 = FX.holidays;

    it('artık yıl: 2028 Şubat 29 gün, 2027 Şubat 28 gün', () => {
        const c28 = calendar(2028, PI, []);
        const c27 = calendar(2027, PI, []);
        expect(c28.months[1].cal).toBe(29);
        expect(c27.months[1].cal).toBe(28);
        // Şubat 2028: 1 Şubat Salı; 29 gün → 21 hafta içi
        expect(c28.months[1].weekdays).toBe(21);
        expect(c28.weekdays).toBe(260);
    });

    it('resmî tatil ve yarım gün: 2027 net kapasite günü 249 (bağımsız hesap)', () => {
        const c = calendar(2027, PI, H2027);
        // 2027: 261 hafta içi; hafta içine denk gelen tam gün tatiller: 1 Oca(Cu), 9-10-11 Mar(Sa,Ça,Pe), 23 Nis(Cu),
        // 17-18-19 May(Pzt,Sa,Ça), 15 Tem(Pe), 30 Ağu(Pzt), 29 Eki(Cu) = 11 gün; yarım günler: 8 Mar(Pzt), 28 Eki(Pe) = 1 gün
        // (15 May Cumartesi). 261 − 11 − 1 = 249.
        expect(c.weekdays).toBe(261);
        expect(c.work).toBe(250);
        expect(c.capDays).toBe(249);
    });

    it('tatil uyarısı: tatil tanımsız yıl', () => {
        const r = compute({ year: 2029, params: FX.params, holidays: H2027, items: [], team: [] });
        expect(r.warnings.some((w) => w.code === 'NO_HOLIDAYS')).toBe(true);
    });

    it('haftalık kontrol: tatile denk gelen hafta günü atlanır', () => {
        const c = calendar(2027, PI, H2027);
        // HAFTA_GUN=1 (Pazartesi). 2027 Mayıs Pazartesileri: 3,10,17,24,31 → 17 Mayıs tatil → 4
        expect(c.months[4].weekly).toBe(4);
    });

    it('2 aylık ve 4 aylık sıklık', () => {
        const f2 = freqInfo(PI, 'BIMONTHLY')!;
        const f4 = freqInfo(PI, 'FOUR_MONTHLY')!;
        expect(defaultMonths(f2, 1)).toEqual([1, 3, 5, 7, 9, 11]);
        expect(defaultMonths(f4, 4)).toEqual([4, 8, 12]);
        expect(validateMonths(f4, [1, 5, 9])).toBeNull();
        expect(validateMonths(f4, [1, 2, 9])).toMatch(/4 aylık dönemde/);
        const cal = calendar(2027, PI, H2027);
        const r = itemCalc({ controlId: 'x', code: 'x', name: 'x', active: true, frequency: 'FOUR_MONTHLY', months: [4, 8, 12], technicalDepth: 2 }, PI, cal, 2027);
        expect(r.annual).toBe(3);
        // Seviye 2: hz 4, uyg 8, deg 4, ik 2; 4 aylık çarpan 0,65 → 2,6 + 5,2 + 2,6 + 1,3 = 11,7 saat/uygulama
        expect(r.unitTotal).toBeCloseTo(11.7, 6);
        expect(r.workload).toBeCloseTo(35.1, 6);
    });

    it('3 aylıktan aylığa geçiş: tekrar sayısı 4 → 12, birim süre çarpanla değişir', () => {
        const cal = calendar(2027, PI, H2027);
        const q = itemCalc({ controlId: 'x', code: 'x', name: 'x', active: true, frequency: 'QUARTERLY', months: [3, 6, 9, 12], technicalDepth: 1 }, PI, cal, 2027);
        const m = itemCalc({ controlId: 'x', code: 'x', name: 'x', active: true, frequency: 'MONTHLY', months: [], technicalDepth: 1 }, PI, cal, 2027);
        expect(q.annual).toBe(4);
        expect(m.annual).toBe(12);
        // Seviye 1 (2+4+2+1=9 saat) × 0,55 = 4,95 ; × 0,35 = 3,15
        expect(q.unitTotal).toBeCloseTo(4.95, 6);
        expect(m.unitTotal).toBeCloseTo(3.15, 6);
    });

    it('yıl ortası eklenen kontrol: geçerlilik başlangıcından önceki dönemler sayılmaz', () => {
        const cal = calendar(2027, PI, H2027);
        const m = itemCalc({ controlId: 'x', code: 'x', name: 'x', active: true, frequency: 'MONTHLY', months: [], technicalDepth: 1, validFrom: '2027-07-01' }, PI, cal, 2027);
        expect(m.annual).toBe(6);
        expect(m.counts.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0]);
        const q = itemCalc({ controlId: 'x', code: 'x', name: 'x', active: true, frequency: 'QUARTERLY', months: [3, 6, 9, 12], technicalDepth: 1, validFrom: '2027-05-15' }, PI, cal, 2027);
        expect(q.annual).toBe(3); // Mart dışarıda; Haziran, Eylül, Aralık
        expect(q.missing).toHaveLength(0);
        const d = itemCalc({ controlId: 'x', code: 'x', name: 'x', active: true, frequency: 'DAILY', months: [], technicalDepth: 1, validFrom: '2027-12-27' }, PI, cal, 2027);
        expect(d.annual).toBe(5); // 27-31 Aralık 2027 Pzt–Cu
    });

    it('yıl ortası pasife alınan kontrol (validTo)', () => {
        const cal = calendar(2027, PI, H2027);
        const m = itemCalc({ controlId: 'x', code: 'x', name: 'x', active: true, frequency: 'SEMI_ANNUAL', months: [6, 12], technicalDepth: 1, validTo: '2027-08-31' }, PI, cal, 2027);
        expect(m.annual).toBe(1);
    });

    it('altı kişilik ekip kapasitesi (bağımsız hesap)', () => {
        const cal = calendar(2027, PI, H2027);
        // SYS: 8 saat, izin 20, eğitim 5, oranlar 0,10+0,10+0,15+0,10 = 0,45
        // net gün = 261 − (261−250+1) − 20 − 5 = 224 ; net saat 1792 ; kapasite = 1792 × 0,55 = 985,6
        const one = staffCapacity({ isActive: true }, PI, cal);
        expect(one.netDays).toBe(224);
        expect(one.capacity).toBeCloseTo(985.6, 6);
        const r = compute({ year: 2027, params: FX.params, holidays: H2027, items: [], team: Array.from({ length: 6 }, (_, i) => ({ userId: 'u' + i, name: 'K' + i, isActive: true })) });
        expect(r.totals.capacity).toBeCloseTo(5913.6, 6);
        // izin artışı: bir kişiye 30 gün izin → 10 gün × 8 × 0,55 = 44 saat azalır
        const r2 = compute({ year: 2027, params: FX.params, holidays: H2027, items: [], team: Array.from({ length: 6 }, (_, i) => ({ userId: 'u' + i, name: 'K' + i, isActive: true, leaveDays: i === 0 ? 30 : null })) });
        expect(r.totals.capacity - r2.totals.capacity).toBeCloseTo(44, 6);
    });

    it('kapasite aşımı uyarısı', () => {
        const items = Array.from({ length: 30 }, (_, i) => ({ controlId: 'c' + i, code: 'c' + i, name: 'c', active: true, frequency: 'DAILY', months: [], technicalDepth: 5, assigneeId: 'u0' }));
        const r = compute({ year: 2027, params: FX.params, holidays: H2027, items, team: [{ userId: 'u0', name: 'K0', isActive: true }] });
        expect(r.warnings.some((w) => w.code === 'TEAM_OVER')).toBe(true);
        expect(r.warnings.some((w) => w.code === 'STAFF_OVER')).toBe(true);
    });

    it('ikinci kontrolcü süresi ayrı kişiye yazılır; günlükte ikinci kontrolcü yok', () => {
        const items = [
            { controlId: 'a', code: 'a', name: 'a', active: true, frequency: 'MONTHLY', months: [], technicalDepth: 1, assigneeId: 'u1', secondControllerId: 'u2' },
            { controlId: 'b', code: 'b', name: 'b', active: true, frequency: 'DAILY', months: [], technicalDepth: 1, assigneeId: 'u1', secondControllerId: 'u2' },
        ];
        const r = compute({ year: 2027, params: FX.params, holidays: H2027, items, team: [{ userId: 'u1', name: 'A', isActive: true }, { userId: 'u2', name: 'B', isActive: true }] });
        const u2 = r.staff.find((s) => s.userId === 'u2')!;
        // aylık seviye 1: ik = 1 × 0,35 = 0,35 × 12 = 4,2 ; günlük ik = 0
        expect(u2.total).toBeCloseTo(4.2, 6);
        expect(u2.count2).toBe(1);
    });

    it('dengeli ay önerisi deterministik', () => {
        const r = compute(inputFor(2027));
        const fi = freqInfo(r.PI, 'QUARTERLY');
        const a = suggestMonths(r, fi, 10);
        const b = suggestMonths(r, fi, 10);
        expect(a).toEqual(b);
        expect(validateMonths(fi, a)).toBeNull();
    });

    it('görev hedef tarihi tatil ve hafta sonunu atlar', () => {
        // 30 Ağustos 2027 Pazartesi (tatil) → 27 Ağustos Cuma
        expect(previousWorkDay(new Date(2027, 7, 30), PI, H2027).getDate()).toBe(27);
        // 31 Ekim 2027 Pazar → 29 Ekim tatil → 28 Ekim (yarım gün, iş günü sayılır)
        expect(previousWorkDay(new Date(2027, 9, 31), PI, H2027).getDate()).toBe(28);
    });
});
