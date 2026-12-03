import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma';

/**
 * Doküman modülü parametreleri. Varsayılanlar kodda; yönetici değişikliği DocSetting tablosunda
 * (Aşama 6'da ayarlar ekranı). Okunan değerler tip ve aralık denetiminden geçer — bozuk kayıt
 * varsayılana düşer. Virüs taraması ZORUNLUDUR (ayarla kapatılamaz): temiz olmayan dosya kullanılamaz.
 */
export interface DocSettings {
    maxFileMb: number;
    tempRetentionHours: number;
    chunkMaxChars: number;
    /** Harici modele gönderilebilecek sınıflar (kullanıcı kararı 2026-12-03). */
    aiExternalClassifications: string[];
}

export const DEFAULT_DOC_SETTINGS: DocSettings = {
    maxFileMb: 10,
    tempRetentionHours: 24,
    chunkMaxChars: 2000,
    aiExternalClassifications: ['PUBLIC', 'INTERNAL'],
};

const RANGES: Partial<Record<keyof DocSettings, [number, number]>> = {
    maxFileMb: [1, 50],
    tempRetentionHours: [1, 720],
    chunkMaxChars: [500, 8000],
};

export function coerceSettings(rows: { key: string; value: unknown }[]): DocSettings {
    const s: DocSettings = { ...DEFAULT_DOC_SETTINGS, aiExternalClassifications: [...DEFAULT_DOC_SETTINGS.aiExternalClassifications] };
    for (const { key, value } of rows) {
        if (!(key in s)) continue;
        const k = key as keyof DocSettings;
        const def = DEFAULT_DOC_SETTINGS[k];
        if (typeof def === 'number' && typeof value === 'number' && Number.isFinite(value)) {
            const [lo, hi] = RANGES[k] ?? [-Infinity, Infinity];
            if (value >= lo && value <= hi) (s as any)[k] = value;
        } else if (typeof def === 'boolean' && typeof value === 'boolean') {
            (s as any)[k] = value;
        } else if (Array.isArray(def) && Array.isArray(value)) {
            (s as any)[k] = value.filter(v => ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'SECRET'].includes(v as string));
        }
    }
    return s;
}

@Injectable()
export class DocSettingsService {
    constructor(private readonly prisma: PrismaService) { }

    async get(): Promise<DocSettings> {
        const rows = await this.prisma.docSetting.findMany();
        return coerceSettings(rows);
    }
}
