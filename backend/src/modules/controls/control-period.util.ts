import { ControlFrequency } from '@prisma/client';

export interface ScopePeriod {
    periodKey: string;
    periodLabel: string;
    start: Date;
    end: Date;
    targetDate: Date;
}

/** Ayın son iş gününü döner (Cmt→Cuma, Paz→Cuma). Native Date rollover kullanır — artık yıl güvenli. */
export function getLastBusinessDay(year: number, month: number): Date {
    const lastDay = new Date(year, month + 1, 0);
    const dow = lastDay.getDay();
    if (dow === 0) lastDay.setDate(lastDay.getDate() - 2);
    else if (dow === 6) lastDay.setDate(lastDay.getDate() - 1);
    return lastDay;
}

/** Yılın tüm Cuma tarihlerini döner (ISO hafta başına 1) */
export function getFridaysInYear(year: number): Date[] {
    const fridays: Date[] = [];
    const d = new Date(year, 0, 1);
    while (d.getDay() !== 5) d.setDate(d.getDate() + 1);
    while (d.getFullYear() === year) {
        fridays.push(new Date(d));
        d.setDate(d.getDate() + 7);
    }
    return fridays;
}

export const TURKISH_MONTH_INDEX: Record<string, number> = {
    'Ocak': 0, 'Şubat': 1, 'Mart': 2, 'Nisan': 3, 'Mayıs': 4, 'Haziran': 5,
    'Temmuz': 6, 'Ağustos': 7, 'Eylül': 8, 'Ekim': 9, 'Kasım': 10, 'Aralık': 11,
};

const MONTH_LABEL_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

const FREQ_GROUP_LABEL_TR: Partial<Record<ControlFrequency, string>> = {
    BIMONTHLY: '2 Aylık', QUARTERLY: '3 Aylık', FOUR_MONTHLY: '4 Aylık', SEMI_ANNUAL: '6 Aylık', ANNUAL: 'Yıllık',
};

/** Referans ay (her periyot penceresinde tek uygulama ayı) kullanan sıklıklar ve pencere uzunlukları — tek kaynak. */
export const REFERENCE_MONTH_INTERVAL: Partial<Record<ControlFrequency, number>> = {
    BIMONTHLY: 2, QUARTERLY: 3, FOUR_MONTHLY: 4, SEMI_ANNUAL: 6, ANNUAL: 12,
};
export const REFERENCE_MONTH_FREQUENCIES = Object.keys(REFERENCE_MONTH_INTERVAL) as ControlFrequency[];
export function usesReferenceMonth(frequency: ControlFrequency | string | null | undefined): boolean {
    return !!frequency && (frequency as ControlFrequency) in REFERENCE_MONTH_INTERVAL;
}

function endOfDay(d: Date): Date {
    const e = new Date(d);
    e.setHours(23, 59, 59, 999);
    return e;
}

/** 1-12 ay numarası dizisini Türkçe ay adı dizisine çevirir (görüntü/saklama amaçlı). */
export function monthNumbersToLabels(months: number[]): string[] {
    return months.map(m => MONTH_LABEL_TR[m - 1]);
}

/** Referans ayı olmayan periyodik kontrollerin sabit takvim uygulama ayları (dönem sonu ayları). */
export const FIXED_CALENDAR_MONTHS: Partial<Record<ControlFrequency, number[]>> = {
    QUARTERLY: [3, 6, 9, 12],
    SEMI_ANNUAL: [6, 12],
    ANNUAL: [12],
    // 2026-12: yeni sıklıklar dönem sonu ayları (eski kayıt yok; yalnız referans ay verilmediğinde)
    BIMONTHLY: [2, 4, 6, 8, 10, 12],
    FOUR_MONTHLY: [4, 8, 12],
};

/**
 * Dönem kaydına yazılacak uygulama ayları — tek kaynak.
 * - QUARTERLY/SEMI_ANNUAL/ANNUAL + referenceMonth: referans ay grubu.
 * - QUARTERLY/SEMI_ANNUAL/ANNUAL, referenceMonth YOK (eski kayıt): sabit test takvimi
 *   (computeScopePeriods'un ürettiği Q/H/YEAR dönemleriyle aynı aylar). Kontrolün eski
 *   selectedMonths değeri (ör. Mart/Eylül) KOPYALANMAZ — 2026-11 kararı; aksi halde
 *   Dönem Kontrolleri ay filtresi üretilen testlerle eşleşmez.
 * - Diğer sıklıklar (AD_HOC vb.): verilen selectedMonths korunur.
 */
export function scopeMonthsFor(frequency: ControlFrequency | string, referenceMonth: number | null | undefined, selectedMonths: string[] | null | undefined): string[] {
    const f = frequency as ControlFrequency;
    if (usesReferenceMonth(f)) return monthNumbersToLabels(periodicMonths(f, referenceMonth, selectedMonths));
    return selectedMonths ?? [];
}

/**
 * Takvimde tek tek taşınmış dönemsel aylar (2026-12, spec 6.2): her takvim penceresinde
 * (3 aylıkta Oca–Mar, Nis–Haz…; 6 aylıkta Oca–Haz, Tem–Ara) TAM BİR ay ve dizilim tek bir
 * referans ayla ifade EDİLEMEZ (ör. 3 aylık Şub/Haz/Ağu/Kas). Düzenli dizilim referans ayla
 * saklanır; bu yüzden referans ayı olmayan eski kayıtların düzenli selectedMonths değerleri
 * (ör. Mart/Eylül) burada eşleşmez ve sabit takvime düşmeye devam eder.
 */
export function customMonthGroup(frequency: ControlFrequency | string, selectedMonths: string[] | null | undefined): number[] | null {
    const interval = REFERENCE_MONTH_INTERVAL[frequency as ControlFrequency];
    if (!interval || !selectedMonths?.length) return null;
    const months = [...new Set(selectedMonths.map(label => TURKISH_MONTH_INDEX[label]))]
        .filter((index): index is number => index !== undefined).map(index => index + 1).sort((a, b) => a - b);
    if (months.length !== selectedMonths.length || months.length !== 12 / interval) return null;
    const windows = new Set(months.map(month => Math.floor((month - 1) / interval)));
    if (windows.size !== months.length) return null;
    const regular = computeMonthGroup(frequency as ControlFrequency, months[0]);
    return regular.length === months.length && regular.every((month, index) => month === months[index]) ? null : months;
}

/** Dönemsel kontrolün uygulama ayları: referans ay grubu → takvimde serbest yerleştirilmiş aylar → sabit dönem sonu ayları. */
export function periodicMonths(frequency: ControlFrequency, referenceMonth: number | null | undefined, selectedMonths?: string[] | null): number[] {
    if (referenceMonth != null) return computeMonthGroup(frequency, referenceMonth);
    return customMonthGroup(frequency, selectedMonths) ?? FIXED_CALENDAR_MONTHS[frequency]!;
}

/**
 * Referans ay + sıklığa göre aynı yıl içindeki ay grubunu döner (1-12).
 * Her zaman kronolojik sırada. QUARTERLY/SEMI_ANNUAL/ANNUAL için kullanıcı
 * seçimi budur — MONTHLY zaten tüm ayları kullanır, bu fonksiyona girmez.
 */
export function computeMonthGroup(frequency: ControlFrequency, referenceMonth: number): number[] {
    if (referenceMonth < 1 || referenceMonth > 12) {
        throw new Error(`computeMonthGroup: geçersiz referenceMonth (${referenceMonth}) — 1-12 olmalı`);
    }
    switch (frequency) {
        case 'MONTHLY':
            return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
        case 'BIMONTHLY':
        case 'QUARTERLY':
        case 'FOUR_MONTHLY': {
            const n = REFERENCE_MONTH_INTERVAL[frequency]!;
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
            throw new Error(`computeMonthGroup: ${frequency} referans-ay seçimi kullanmaz`);
    }
}

/**
 * Frekansa göre takvim-doğru dönem listesi üretir. Çeyrek/yarıyıl/ay sınırları
 * gerçek takvim aralıklarıdır (kullanıcı seçimi değil) — hedef tarih için mevcut
 * getLastBusinessDay yeniden kullanılır.
 */
export function computeScopePeriods(
    frequency: ControlFrequency,
    year: number,
    opts: { selectedMonths?: string[]; controlDate?: Date | null; referenceMonth?: number | null } = {},
): ScopePeriod[] {
    // Referans-ay seçimi verilmişse QUARTERLY/SEMI_ANNUAL/ANNUAL için M01..M12
    // periodKey uzayını kullan (MONTHLY ile aynı anahtar uzayı — bkz. plan D4:
    // bu sayede changePeriodicity'nin var olan periodKey-diff mantığı ay-grubu
    // değişikliğini de otomatik doğru eşler, yeni bir remap mekanizması gerekmez).
    // referenceMonth verilmemişse (eski/legacy scope kayıtları) aşağıdaki sabit-
    // takvim dalları AYNEN çalışmaya devam eder — geriye dönük uyumluluk korunur.
    // 2 aylık / 4 aylık (2026-12) eski kayıt taşımaz: referans ay yoksa dönem sonu ayları, her zaman M-anahtarları.
    const isNewInterval = frequency === 'BIMONTHLY' || frequency === 'FOUR_MONTHLY';
    if ((usesReferenceMonth(frequency) && (opts.referenceMonth != null || customMonthGroup(frequency, opts.selectedMonths))) || isNewInterval) {
        const months = periodicMonths(frequency, opts.referenceMonth, opts.selectedMonths);
        const groupLabel = FREQ_GROUP_LABEL_TR[frequency];
        return months.map(m => ({
            periodKey: `M${m.toString().padStart(2, '0')}`,
            periodLabel: `${MONTH_LABEL_TR[m - 1]} ${year} — ${groupLabel} uygulama ayı`,
            start: new Date(year, m - 1, 1),
            end: endOfDay(new Date(year, m, 0)),
            targetDate: getLastBusinessDay(year, m - 1),
        }));
    }
    switch (frequency) {
        case 'ANNUAL': {
            const target = getLastBusinessDay(year, 11);
            return [{
                periodKey: 'YEAR', periodLabel: `${year} Yılı`,
                start: new Date(year, 0, 1), end: endOfDay(new Date(year, 11, 31)), targetDate: target,
            }];
        }
        case 'SEMI_ANNUAL': {
            return [
                { periodKey: 'H1', periodLabel: `${year} — 1. Yarıyıl (Oca-Haz)`, start: new Date(year, 0, 1), end: endOfDay(new Date(year, 5, 30)), targetDate: getLastBusinessDay(year, 5) },
                { periodKey: 'H2', periodLabel: `${year} — 2. Yarıyıl (Tem-Ara)`, start: new Date(year, 6, 1), end: endOfDay(new Date(year, 11, 31)), targetDate: getLastBusinessDay(year, 11) },
            ];
        }
        case 'QUARTERLY': {
            const labels = ['1. Çeyrek (Oca-Mar)', '2. Çeyrek (Nis-Haz)', '3. Çeyrek (Tem-Eyl)', '4. Çeyrek (Eki-Ara)'];
            const periods: ScopePeriod[] = [];
            for (let q = 0; q < 4; q++) {
                const startMonth = q * 3;
                const endMonth = startMonth + 2;
                periods.push({
                    periodKey: `Q${q + 1}`,
                    periodLabel: `${year} — ${labels[q]}`,
                    start: new Date(year, startMonth, 1),
                    end: endOfDay(new Date(year, endMonth + 1, 0)),
                    targetDate: getLastBusinessDay(year, endMonth),
                });
            }
            return periods;
        }
        case 'DAILY':
        case 'WEEKLY':
        case 'MONTHLY': {
            const periods: ScopePeriod[] = [];
            for (let m = 0; m < 12; m++) {
                periods.push({
                    periodKey: `M${(m + 1).toString().padStart(2, '0')}`,
                    periodLabel: `${MONTH_LABEL_TR[m]} ${year}`,
                    start: new Date(year, m, 1),
                    end: endOfDay(new Date(year, m + 1, 0)),
                    targetDate: getLastBusinessDay(year, m),
                });
            }
            return periods;
        }
        case 'AD_HOC':
        default: {
            // Tekil tarih: scope.controlDate > selectedMonths[0] (son iş günü) > yılın son iş günü
            let target: Date;
            if (opts.controlDate) {
                target = opts.controlDate;
            } else if (opts.selectedMonths && opts.selectedMonths.length > 0) {
                const mi = TURKISH_MONTH_INDEX[opts.selectedMonths[0]];
                target = mi !== undefined ? getLastBusinessDay(year, mi) : getLastBusinessDay(year, 11);
            } else {
                target = getLastBusinessDay(year, 11);
            }
            return [{
                periodKey: 'ADHOC', periodLabel: `${year} — Arızi`,
                start: new Date(year, 0, 1), end: endOfDay(new Date(year, 11, 31)), targetDate: target,
            }];
        }
    }
}

/**
 * Geçerlilik aralığı dışında kalan dönemleri eler (yıl ortası eklenen / pasife alınan kontrol, 2026-12).
 * Dönem, hedef tarihi aralıktaysa planlanır. Sınır verilmezse liste aynen döner.
 */
export function filterPeriodsByValidity(periods: ScopePeriod[], from?: Date | null, to?: Date | null): ScopePeriod[] {
    if (!from && !to) return periods;
    const f = from ? new Date(from.getFullYear(), from.getMonth(), from.getDate()) : null;
    const t = to ? endOfDay(to) : null;
    return periods.filter(p => (!f || p.targetDate >= f) && (!t || p.targetDate <= t));
}

/**
 * Hedef tarihi geriye doğru ilk iş gününe çeker: hafta sonu ve TAM GÜN resmî tatiller atlanır (2026-12).
 * `holidays` YYYY-MM-DD kümesidir; boşsa yalnız hafta sonu kuralı uygulanır (getLastBusinessDay ile aynı sonuç).
 */
export function shiftToWorkDay(date: Date, holidays: Set<string>, weekend: Set<number> = new Set([6, 0])): Date {
    const d = new Date(date);
    const key = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    for (let i = 0; i < 31 && (weekend.has(d.getDay()) || holidays.has(key(d))); i++) d.setDate(d.getDate() - 1);
    return d;
}
