import { allowedTargets, changesToItems, generationStatus, liveKpis, missingFields, monthsPayload, movedMonths, planningStatus, saveBlockers, simulateRow, testMonths } from '@/components/controls/calendar/calendar-model';
import type { PlanRow } from '@/types/planning';

const zeros = () => new Array(12).fill(0);
function row(partial: Partial<PlanRow>): PlanRow {
    return {
        controlId: 'c1', code: '2026-BTK-0001', name: 'Kontrol', controlCode: 'BTK-0001', status: 'ACTIVE', eligible: true,
        inScope: true, active: true, hasScope: false, scopeId: null, scopeCode: null, removedScope: false, inDraft: true,
        pendingAction: 'ADD', versionBehind: false, version: 1, referenceMonth: null, frequency: 'QUARTERLY', freqName: '3 Aylık',
        months: [3, 6, 9, 12], counts: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], annual: 4,
        unit: { hz: 1, uyg: 1, deg: 1, ik: 1 }, src: { hz: '', uyg: '', deg: '', ik: '' }, secondRequired: true, firstUnit: 3, unitTotal: 4,
        workload: 16, firstWL: 12, secondWL: 4, monthlyWL: [0, 0, 4, 0, 0, 4, 0, 0, 4, 0, 0, 4], monthlyFirst: [0, 0, 3, 0, 0, 3, 0, 0, 3, 0, 0, 3],
        monthlySecond: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], missing: [], auto: null, gmyId: null, directorateId: 'd1', orgUnitId: null,
        areaCode: null, subAreaCode: null, kindCode: null, nature: null, methodCode: null, priorityCode: null, technicalDepth: null, automation: null,
        automationPotential: null, automationType: null, optimizationGroupId: null, assigneeId: 'u1', secondControllerId: 'u2', validFrom: null, validTo: null,
        riskIds: [], regulationArticleIds: [], hasMehaz: false, plannedStartDate: null, plannedEndDate: null, planningNote: null, yearOverrides: {},
        ...partial,
    } as PlanRow;
}

describe('Takvim hesap modeli', () => {
    const future = { year: 2027, today: new Date(2026, 11, 4) };

    it('günlük/haftalık/aylık kontrolde her ay bir test, dönemselde kendi ayları (spec 6.3)', () => {
        expect(testMonths(row({ frequency: 'DAILY', months: [], counts: new Array(12).fill(21) }))).toHaveLength(12);
        expect(testMonths(row({ frequency: 'WEEKLY', months: [], counts: new Array(12).fill(4) }))).toHaveLength(12);
        expect(testMonths(row({}))).toEqual([3, 6, 9, 12]);
        expect(testMonths(row({ frequency: 'SEMI_ANNUAL', months: [6, 12] }))).toHaveLength(2);
        expect(testMonths(row({ frequency: 'ANNUAL', months: [12] }))).toHaveLength(1);
    });

    it('dönemsel kutucuklar aralık korunarak birlikte taşınır; yıllıkta tek, arızide yalnız sürüklenen kutucuk', () => {
        expect(movedMonths('QUARTERLY', [3, 6, 9, 12], 6, 1)).toEqual([1, 4, 7, 10]);
        expect(movedMonths('QUARTERLY', [1, 4, 7, 10], 10, 11)).toEqual([2, 5, 8, 11]);
        expect(movedMonths('SEMI_ANNUAL', [6, 12], 12, 8)).toEqual([2, 8]);
        expect(movedMonths('SEMI_ANNUAL', [6, 12], 6, 1)).toEqual([1, 7]);
        expect(movedMonths('ANNUAL', [12], 12, 4)).toEqual([4]);
        expect(movedMonths('AD_HOC', [3, 12], 12, 8)).toEqual([3, 8]);
        // Düzensiz kalmış dizilim de taşımada düzene girer.
        expect(movedMonths('QUARTERLY', [2, 5, 9, 12], 2, 1)).toEqual([1, 4, 7, 10]);
    });

    it('kutucuk dolu olmayan, geçmiş ve geçerlilik dışı olmayan her aya bırakılabilir (spec 6.4)', () => {
        expect(allowedTargets(row({}), [3, 6, 9, 12], 6, future)).toEqual([1, 2, 4, 5, 7, 8, 10, 11]);
        expect(allowedTargets(row({ frequency: 'SEMI_ANNUAL', months: [6, 12] }), [6, 12], 12, future)).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 10, 11]);
        expect(allowedTargets(row({ frequency: 'ANNUAL', months: [12] }), [12], 12, future)).toHaveLength(11);
        expect(allowedTargets(row({ frequency: 'MONTHLY', months: [] }), [], 5, future)).toEqual([]);
        expect(allowedTargets(row({ frequency: 'DAILY', months: [] }), [], 5, future)).toEqual([]);
        // Cari yıl: geçmiş aylar kapalı (Aralık 2026'da yalnız Aralık açık, o da dolu).
        expect(allowedTargets(row({}), [3, 6, 9, 12], 12, { year: 2026, today: new Date(2026, 11, 4) })).toEqual([]);
        // Geçerlilik başlangıcından önceki aylar kapalı.
        expect(allowedTargets(row({ plannedStartDate: '2027-05-01' }), [3, 6, 9, 12], 6, future)).toEqual([5, 7, 8, 10, 11]);
    });

    it('toplu Plana al kaydedilmeden simüle edilir; kontrolcü/ay eksikse kaydetme engellenir', () => {
        const out = row({ inScope: false, inDraft: false, assigneeId: null, secondControllerId: null, frequency: 'SEMI_ANNUAL', months: [6, 12] });
        const scoped = simulateRow(out, { scopeIn: true });
        expect(scoped.inScope).toBe(true);
        expect(testMonths(scoped)).toEqual([6, 12]);
        expect(saveBlockers([scoped], { c1: { scopeIn: true } })).toEqual([{ code: '2026-BTK-0001', missing: ['1. kontrolcü', '2. kontrolcü'] }]);
        const assigned = simulateRow(out, { scopeIn: true, assigneeId: 'u1', secondControllerId: 'u2' });
        expect(saveBlockers([assigned], { c1: { scopeIn: true } })).toEqual([]);
        // Değişmemiş satırlar kaydı engellemez.
        expect(saveBlockers([scoped], {})).toEqual([]);
        const items = changesToItems(new Map([[out.controlId, out]]), { c1: { scopeIn: true, assigneeId: 'u1', secondControllerId: 'u2' } });
        expect(items).toEqual([{ controlId: 'c1', inScope: true, assigneeId: 'u1', secondControllerId: 'u2' }]);
    });

    it('düzenli dizilim referans ayla, düzensiz dizilim ay adlarıyla kaydedilir', () => {
        expect(monthsPayload('QUARTERLY', [2, 5, 8, 11]).referenceMonth).toBe(2);
        expect(monthsPayload('QUARTERLY', [3, 5, 9, 12])).toEqual({ referenceMonth: null, selectedMonths: ['Mart', 'Mayıs', 'Eylül', 'Aralık'] });
        expect(monthsPayload('ANNUAL', [7]).referenceMonth).toBe(7);
    });

    it('ay taşıma iş yükünü hedef aya kaydırır ve göstergeler anlık güncellenir (spec 6.2, 6.6)', () => {
        const moved = simulateRow(row({}), { months: [3, 5, 9, 12] });
        expect(moved.counts[5]).toBe(0);
        expect(moved.counts[4]).toBe(1);
        expect(moved.monthlyWL[4]).toBe(4);
        const monthly = new Array(12).fill(0).map((_, i) => ({ no: i + 1, name: '', exec: 0, wl: 0, first: 0, second: 0, cap: 3, util: 0, distinct: 0 }));
        const kpis = liveKpis([moved], monthly, [], 1);
        expect(kpis.monthlyWL[4]).toBe(4);
        expect(kpis.overMonths).toEqual([3, 5, 9, 12]);
        expect(kpis.plannedTests).toBe(4);
    });

    it('planlama ve test üretim durumları', () => {
        expect(planningStatus(row({ inScope: false, inDraft: false }), false)).toBe('NOT_PLANNED');
        expect(planningStatus(row({ secondControllerId: null }), false)).toBe('INCOMPLETE');
        expect(missingFields(row({ assigneeId: null }))).toContain('1. kontrolcü');
        expect(planningStatus(row({}), true)).toBe('UNSAVED');
        expect(planningStatus(row({ draftApplied: false }), false)).toBe('PENDING');
        expect(planningStatus(row({ draftApplied: true }), false)).toBe('PLANNED');
        expect(generationStatus(row({ tests: { generated: 0, started: 0, completed: 0, byMonth: {} } })).status).toBe('NONE');
        expect(generationStatus(row({ tests: { generated: 2, started: 0, completed: 0, byMonth: {} } })).status).toBe('PARTIAL');
        expect(generationStatus(row({ tests: { generated: 4, started: 0, completed: 0, byMonth: {} } })).status).toBe('DONE');
    });

    it('kaydedilmemiş değişiklikler taslak kalemine çevrilir', () => {
        const r = row({});
        const items = changesToItems(new Map([[r.controlId, r]]), { c1: { months: [3, 5, 9, 12], assigneeId: null } });
        expect(items).toEqual([{ controlId: 'c1', inScope: true, frequency: 'QUARTERLY', referenceMonth: null, selectedMonths: ['Mart', 'Mayıs', 'Eylül', 'Aralık'], reason: 'Takvimde ay değişikliği', assigneeId: '' }]);
    });
});

describe('testForMonth', () => {
    const { testForMonth } = require('@/components/controls/calendar/calendar-model');
    const row: any = {
        frequency: 'QUARTERLY', months: [3, 6, 9, 12], counts: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
        tests: { generated: 4, started: 0, completed: 0, byMonth: { 3: { testNo: 'X-T1', status: 'BEKLIYOR' }, 6: { testNo: 'X-T2', status: 'BEKLIYOR' }, 9: { testNo: 'X-T3', status: 'BEKLIYOR' }, 12: { testNo: 'X-T4', status: 'BEKLIYOR' } } },
    };
    it('değişiklik yoksa ayın testini döner', () => {
        expect(testForMonth(row, undefined, 6)).toEqual({ testNo: 'X-T2', status: 'BEKLIYOR', fromMonth: 6 });
        expect(testForMonth(row, undefined, 5)).toBeNull();
    });
    it('taşınan çip dönem sırasındaki testi taşır (kod korunur)', () => {
        const change = { months: [3, 5, 9, 12] };
        expect(testForMonth(row, change, 5)).toEqual({ testNo: 'X-T2', status: 'BEKLIYOR', fromMonth: 6 });
        expect(testForMonth(row, change, 3)?.fromMonth).toBe(3);
    });
});

describe('testForMonth + simulateRow', () => {
    const { testForMonth, simulateRow } = require('@/components/controls/calendar/calendar-model');
    it('simüle edilmiş satırda da taşınan testi bulur', () => {
        const zero = new Array(12).fill(0);
        const row: any = {
            frequency: 'QUARTERLY', months: [2, 6, 9, 12], counts: [0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1], monthlyWL: zero, monthlyFirst: zero, monthlySecond: zero,
            tests: { generated: 4, started: 0, completed: 0, byMonth: { 2: { testNo: 'X-T1', status: 'BEKLIYOR' }, 6: { testNo: 'X-T2', status: 'BEKLIYOR' }, 9: { testNo: 'X-T3', status: 'BEKLIYOR' }, 12: { testNo: 'X-T4', status: 'BEKLIYOR' } } },
        };
        const change = { months: [2, 5, 9, 12] };
        expect(testForMonth(simulateRow(row, change), change, 5)).toEqual({ testNo: 'X-T2', status: 'BEKLIYOR', fromMonth: 6 });
    });
});

describe('testForMonth — kaydedilmiş, üretilmemiş taşıma', () => {
    const { testForMonth } = require('@/components/controls/calendar/calendar-model');
    it('kayıtlı aylar üretilmiş testlerden farklıysa dönem sırasıyla eşler', () => {
        const row: any = {
            frequency: 'QUARTERLY', months: [2, 5, 9, 12], counts: [0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1],
            tests: { generated: 4, started: 0, completed: 0, byMonth: { 2: { testNo: 'X-T1', status: 'BEKLIYOR' }, 6: { testNo: 'X-T2', status: 'BEKLIYOR' }, 9: { testNo: 'X-T3', status: 'BEKLIYOR' }, 12: { testNo: 'X-T4', status: 'BEKLIYOR' } } },
        };
        expect(testForMonth(row, undefined, 5)).toEqual({ testNo: 'X-T2', status: 'BEKLIYOR', fromMonth: 6 });
        expect(testForMonth(row, undefined, 9)?.fromMonth).toBe(9);
    });
});
