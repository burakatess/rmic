import { nextCounterValue } from '../../common/util/sequential-id';

/**
 * Kalıcı kontrol kodu — BTK.XXXX (nokta ayıracı, tire YOK), yıl içermez.
 * `RecordCounter` (scope: 'control-code') üzerinden atomik üretilir — aynı
 * deseni actions/audits/risk-simulation modülleri de kullanıyor (bkz.
 * common/util/sequential-id.ts). padStart(4,'0') 9999 sonrası kesmez,
 * doğal olarak 5+ haneye genişler.
 */
export async function generateControlCode(db: Parameters<typeof nextCounterValue>[0]): Promise<string> {
    const value = await nextCounterValue(db, 'control-code');
    return `BTK.${value.toString().padStart(4, '0')}`;
}

/** Elle girilen kontrol kodu biçimi — arayüzdeki kuralla aynı: "BTK." + en az 4 rakam (ör. BTK.0001). */
export const CONTROL_CODE_PATTERN = /^BTK\.\d{4,}$/;
export const CONTROL_CODE_FORMAT_MESSAGE = 'Kontrol kodu BTK.0001 biçiminde olmalıdır ("BTK." ve en az 4 rakam).';
