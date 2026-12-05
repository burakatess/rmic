import { computeMonthGroup, computeScopePeriods, customMonthGroup, monthNumbersToLabels, periodicMonths, scopeMonthsFor } from './control-period.util';

describe('computeMonthGroup', () => {
    it('QUARTERLY — tüm 12 referans ayı doğru gruplar üretir', () => {
        const expected: Record<number, number[]> = {
            1: [1, 4, 7, 10], 2: [2, 5, 8, 11], 3: [3, 6, 9, 12],
            4: [1, 4, 7, 10], 5: [2, 5, 8, 11], 6: [3, 6, 9, 12],
            7: [1, 4, 7, 10], 8: [2, 5, 8, 11], 9: [3, 6, 9, 12],
            10: [1, 4, 7, 10], 11: [2, 5, 8, 11], 12: [3, 6, 9, 12],
        };
        for (const [ref, group] of Object.entries(expected)) {
            expect(computeMonthGroup('QUARTERLY', Number(ref))).toEqual(group);
        }
    });

    it('QUARTERLY — spec örnekleri: Mart→{3,6,9,12}, Ağustos→{2,5,8,11}, Ocak→{1,4,7,10}', () => {
        expect(computeMonthGroup('QUARTERLY', 3)).toEqual([3, 6, 9, 12]);
        expect(computeMonthGroup('QUARTERLY', 8)).toEqual([2, 5, 8, 11]);
        expect(computeMonthGroup('QUARTERLY', 1)).toEqual([1, 4, 7, 10]);
    });

    it('SEMI_ANNUAL — spec örnekleri: Şubat→{2,8}, Ekim→{4,10}', () => {
        expect(computeMonthGroup('SEMI_ANNUAL', 2)).toEqual([2, 8]);
        expect(computeMonthGroup('SEMI_ANNUAL', 10)).toEqual([4, 10]);
    });

    it('SEMI_ANNUAL — ref<=6 ise +6, aksi halde -6, her zaman sıralı', () => {
        expect(computeMonthGroup('SEMI_ANNUAL', 1)).toEqual([1, 7]);
        expect(computeMonthGroup('SEMI_ANNUAL', 6)).toEqual([6, 12]);
        expect(computeMonthGroup('SEMI_ANNUAL', 7)).toEqual([1, 7]);
        expect(computeMonthGroup('SEMI_ANNUAL', 12)).toEqual([6, 12]);
    });

    it('ANNUAL — yalnızca referans ayı döner, her ay seçilebilir', () => {
        for (let m = 1; m <= 12; m++) expect(computeMonthGroup('ANNUAL', m)).toEqual([m]);
    });

    it('MONTHLY — referans aydan bağımsız tüm 12 ay', () => {
        expect(computeMonthGroup('MONTHLY', 5)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });

    it('geçersiz referenceMonth (0, 13) reddedilir', () => {
        expect(() => computeMonthGroup('QUARTERLY', 0)).toThrow();
        expect(() => computeMonthGroup('QUARTERLY', 13)).toThrow();
    });

    it('DAILY/WEEKLY/AD_HOC referans-ay seçimi kullanmaz — hata fırlatır', () => {
        expect(() => computeMonthGroup('DAILY', 5)).toThrow();
        expect(() => computeMonthGroup('AD_HOC', 5)).toThrow();
    });
});

describe('monthNumbersToLabels', () => {
    it('ay numaralarını Türkçe adlara çevirir', () => {
        expect(monthNumbersToLabels([2, 5, 8, 11])).toEqual(['Şubat', 'Mayıs', 'Ağustos', 'Kasım']);
    });
});

describe('computeScopePeriods — referenceMonth ile genişletme', () => {
    it('QUARTERLY + referenceMonth=8 → M02/M05/M08/M11 periodKey, kronolojik sırada', () => {
        const periods = computeScopePeriods('QUARTERLY', 2026, { referenceMonth: 8 });
        expect(periods.map(p => p.periodKey)).toEqual(['M02', 'M05', 'M08', 'M11']);
        expect(periods).toHaveLength(4);
    });

    it('SEMI_ANNUAL + referenceMonth=10 → M04/M10', () => {
        const periods = computeScopePeriods('SEMI_ANNUAL', 2026, { referenceMonth: 10 });
        expect(periods.map(p => p.periodKey)).toEqual(['M04', 'M10']);
    });

    it('ANNUAL + referenceMonth=6 → tek M06 dönemi (artık Aralık\'a sabit değil)', () => {
        const periods = computeScopePeriods('ANNUAL', 2026, { referenceMonth: 6 });
        expect(periods.map(p => p.periodKey)).toEqual(['M06']);
        expect(periods[0].targetDate.getMonth()).toBe(5); // Haziran (0-indexed)
    });

    it('hedef tarih ayın son iş günü kuralını korur (referenceMonth ile de)', () => {
        const periods = computeScopePeriods('QUARTERLY', 2026, { referenceMonth: 3 });
        const marPeriod = periods.find(p => p.periodKey === 'M03')!;
        expect(marPeriod.targetDate.getFullYear()).toBe(2026);
        expect(marPeriod.targetDate.getMonth()).toBe(2); // Mart
        expect(marPeriod.targetDate.getDate()).toBeGreaterThanOrEqual(27); // ayın son günlerinde
    });

    it('GERİYE DÖNÜK UYUMLULUK: referenceMonth verilmezse QUARTERLY eski sabit takvimi (Q1-Q4) kullanır', () => {
        const periods = computeScopePeriods('QUARTERLY', 2026, {});
        expect(periods.map(p => p.periodKey)).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    });

    it('GERİYE DÖNÜK UYUMLULUK: referenceMonth verilmezse SEMI_ANNUAL eski H1/H2 kullanır', () => {
        const periods = computeScopePeriods('SEMI_ANNUAL', 2026, {});
        expect(periods.map(p => p.periodKey)).toEqual(['H1', 'H2']);
    });

    it('GERİYE DÖNÜK UYUMLULUK: referenceMonth verilmezse ANNUAL eski YEAR (Aralık hedef) kullanır', () => {
        const periods = computeScopePeriods('ANNUAL', 2026, {});
        expect(periods.map(p => p.periodKey)).toEqual(['YEAR']);
        expect(periods[0].targetDate.getMonth()).toBe(11); // Aralık
    });

    it('MONTHLY, WEEKLY, DAILY, AD_HOC referenceMonth verilse bile etkilenmez', () => {
        const monthly = computeScopePeriods('MONTHLY', 2026, { referenceMonth: 5 });
        expect(monthly).toHaveLength(12);
        expect(monthly.map(p => p.periodKey)[0]).toBe('M01');

        for (const frequency of ['DAILY', 'WEEKLY'] as const) {
            expect(computeScopePeriods(frequency, 2026, { referenceMonth: 5 })).toEqual(monthly);
        }

        const adhoc = computeScopePeriods('AD_HOC', 2026, { referenceMonth: 5, controlDate: new Date(2026, 3, 15) });
        expect(adhoc[0].periodKey).toBe('ADHOC');
        expect(adhoc[0].targetDate).toEqual(new Date(2026, 3, 15));
    });
});

describe('scopeMonthsFor — dönem kaydının uygulama ayları (tek kaynak)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    it('referans ayı olmayan periyodik kontrol sabit test takvimini alır; eski ay listesi kopyalanmaz', () => {
        expect(scopeMonthsFor('QUARTERLY', null, ['Mart', 'Eylül'])).toEqual(['Mart', 'Haziran', 'Eylül', 'Aralık']);
        expect(scopeMonthsFor('SEMI_ANNUAL', null, ['Mart', 'Eylül'])).toEqual(['Haziran', 'Aralık']);
        expect(scopeMonthsFor('ANNUAL', undefined, [])).toEqual(['Aralık']);
    });
    it('referans ay varsa ay grubu; diğer sıklıklarda verilen aylar korunur', () => {
        expect(scopeMonthsFor('QUARTERLY', 1, ['Mart'])).toEqual(['Ocak', 'Nisan', 'Temmuz', 'Ekim']);
        expect(scopeMonthsFor('SEMI_ANNUAL', 8, [])).toEqual(['Şubat', 'Ağustos']);
        expect(scopeMonthsFor('AD_HOC', null, ['Mayıs'])).toEqual(['Mayıs']);
        expect(scopeMonthsFor('MONTHLY', null, null)).toEqual([]);
    });
});

describe('customMonthGroup — takvimde tek tek taşınmış dönemsel aylar (spec 6.2)', () => {
    it('her pencerede tek ay olan düzensiz dizilimi kabul eder', () => {
        expect(customMonthGroup('QUARTERLY', ['Şubat', 'Haziran', 'Ağustos', 'Kasım'])).toEqual([2, 6, 8, 11]);
        expect(customMonthGroup('SEMI_ANNUAL', ['Mart', 'Ekim'])).toEqual([3, 10]);
    });
    it('düzenli dizilimi (referans ayla ifade edilebilen) kabul etmez — eski kayıtlar sabit takvimde kalır', () => {
        expect(customMonthGroup('QUARTERLY', ['Şubat', 'Mayıs', 'Ağustos', 'Kasım'])).toBeNull();
        expect(customMonthGroup('SEMI_ANNUAL', ['Mart', 'Eylül'])).toBeNull();
        expect(customMonthGroup('ANNUAL', ['Mayıs'])).toBeNull();
    });
    it('pencere ihlali, eksik/fazla ay ve geçersiz adları reddeder', () => {
        expect(customMonthGroup('QUARTERLY', ['Ocak', 'Mart', 'Ağustos', 'Kasım'])).toBeNull(); // Q1'de iki ay, Q2 boş
        expect(customMonthGroup('QUARTERLY', ['Şubat', 'Haziran', 'Ağustos'])).toBeNull();
        expect(customMonthGroup('QUARTERLY', ['Şubat', 'Haziran', 'Ağustos', 'Foo'])).toBeNull();
        expect(customMonthGroup('MONTHLY', ['Ocak'])).toBeNull();
    });
    it('dönem anahtarları ay bazlı (M01..M12) üretilir ve scopeMonthsFor aynı ayları döner', () => {
        const periods = computeScopePeriods('QUARTERLY', 2026, { selectedMonths: ['Şubat', 'Haziran', 'Ağustos', 'Kasım'] });
        expect(periods.map(p => p.periodKey)).toEqual(['M02', 'M06', 'M08', 'M11']);
        expect(scopeMonthsFor('QUARTERLY', null, ['Şubat', 'Haziran', 'Ağustos', 'Kasım'])).toEqual(['Şubat', 'Haziran', 'Ağustos', 'Kasım']);
        expect(periodicMonths('QUARTERLY', 3, ['Şubat', 'Haziran', 'Ağustos', 'Kasım'])).toEqual([3, 6, 9, 12]); // referans ay önceliklidir
    });
});
