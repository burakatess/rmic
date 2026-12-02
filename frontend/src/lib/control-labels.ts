/** Kontrol sıklığı Türkçe etiketleri — tüm kontrol ekranlarında tek kaynak (ham enum değeri gösterilmez). */
export const FREQUENCY_LABELS: Record<string, string> = {
    DAILY: 'Günlük', WEEKLY: 'Haftalık', MONTHLY: 'Aylık',
    QUARTERLY: '3 Aylık', SEMI_ANNUAL: '6 Aylık', ANNUAL: 'Yıllık', AD_HOC: 'Arızi',
    BIMONTHLY: '2 Aylık', FOUR_MONTHLY: '4 Aylık',
};

export const frequencyText = (f?: string | null): string => (f ? FREQUENCY_LABELS[f] ?? f : '—');

export const CONTROL_NATURE_LABELS = {
    PREVENTIVE: 'Önleyici',
    DETECTIVE: 'Tespit edici',
    CORRECTIVE: 'Düzeltici',
} as const;
