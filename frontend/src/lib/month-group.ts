// Backend'deki computeMonthGroup'un (backend/src/modules/controls/control-period.util.ts)
// TS portu — yalnızca ANLIK UI önizlemesi için. Kalıcı hesap her zaman backend'de
// yapılır (referenceMonth gönderilir, selectedMonths backend'de hesaplanır) —
// bu dosya asla kayıt/persist yolunda tek doğruluk kaynağı olarak kullanılmaz.

export const MONTH_LABELS_TR = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];

/** Referans ay kullanan sıklıklar ve pencere uzunlukları (backend REFERENCE_MONTH_INTERVAL ile aynı). */
export const REFERENCE_MONTH_INTERVAL: Record<string, number> = { BIMONTHLY: 2, QUARTERLY: 3, FOUR_MONTHLY: 4, SEMI_ANNUAL: 6, ANNUAL: 12 };
export const usesReferenceMonth = (f?: string | null) => !!f && f in REFERENCE_MONTH_INTERVAL;

export function computeMonthGroup(frequency: string, referenceMonth: number): number[] {
    if (referenceMonth < 1 || referenceMonth > 12) return [];
    switch (frequency) {
        case 'MONTHLY':
            return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
        case 'BIMONTHLY':
        case 'QUARTERLY':
        case 'FOUR_MONTHLY': {
            const n = REFERENCE_MONTH_INTERVAL[frequency];
            return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
                .filter(m => (((m - referenceMonth) % n) + n) % n === 0);
        }
        case 'SEMI_ANNUAL': {
            const other = referenceMonth <= 6 ? referenceMonth + 6 : referenceMonth - 6;
            return [referenceMonth, other].sort((a, b) => a - b);
        }
        case 'ANNUAL':
            return [referenceMonth];
        default:
            return [];
    }
}
