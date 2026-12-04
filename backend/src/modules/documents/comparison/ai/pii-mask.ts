/**
 * Harici modele gönderim öncesi kişisel veri maskeleme (KVKK; kullanıcı kararı 2026-12-03).
 * Kural tabanlıdır: TCKN (sağlama algoritmasıyla), IBAN, kredi kartı (Luhn), e-posta, telefon.
 * Yanlış pozitif (ör. 11 haneli bir sözleşme no) maskelenir — güvenli tarafta kalınır.
 * Ad-soyad gibi serbest metin kişisel veriler kural tabanlı yakalanamaz; arayüz bunu açıkça yazar.
 */
export type PiiKind = 'TCKN' | 'IBAN' | 'KART' | 'EPOSTA' | 'TELEFON';

export interface MaskResult {
    text: string;
    counts: Partial<Record<PiiKind, number>>;
}

export function isValidTckn(s: string): boolean {
    if (!/^[1-9]\d{10}$/.test(s)) return false;
    const d = s.split('').map(Number);
    const odd = d[0] + d[2] + d[4] + d[6] + d[8];
    const even = d[1] + d[3] + d[5] + d[7];
    const d10 = (((odd * 7 - even) % 10) + 10) % 10;
    const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
    return d[9] === d10 && d[10] === d11;
}

export function luhn(digits: string): boolean {
    let sum = 0;
    let dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
        let n = digits.charCodeAt(i) - 48;
        if (dbl) { n *= 2; if (n > 9) n -= 9; }
        sum += n;
        dbl = !dbl;
    }
    return digits.length >= 13 && sum % 10 === 0;
}

// Unicode sınırları: JS \b Türkçe harflerde çalışmaz.
const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

const RULES: Array<{ kind: PiiKind; re: RegExp; accept?: (m: string) => boolean }> = [
    { kind: 'EPOSTA', re: new RegExp(`${B}[\\p{L}\\p{N}._%+-]+@[\\p{L}\\p{N}.-]+\\.[\\p{L}]{2,}${E}`, 'gu') },
    { kind: 'IBAN', re: new RegExp(`${B}TR\\s?\\d{2}(?:\\s?\\d{4}){5}\\s?\\d{2}${E}`, 'giu') },
    { kind: 'KART', re: new RegExp(`${B}\\d{4}(?:[ -]?\\d{4}){2}[ -]?\\d{1,7}${E}`, 'gu'), accept: (m) => luhn(m.replace(/\D/g, '')) && m.replace(/\D/g, '').length <= 19 },
    { kind: 'TCKN', re: new RegExp(`${B}[1-9]\\d{10}${E}`, 'gu'), accept: isValidTckn },
    // TR telefon: +90 / 0 ile başlayan 10 haneli (5xx mobil veya alan kodu), boşluk/tire/parantez serbest.
    { kind: 'TELEFON', re: new RegExp(`${B}(?:\\+90[\\s-]?|0)?\\(?[2-5]\\d{2}\\)?[\\s-]?\\d{3}[\\s-]?\\d{2}[\\s-]?\\d{2}${E}`, 'gu'), accept: (m) => { const n = m.replace(/\D/g, '').replace(/^90/, '').replace(/^0/, ''); return n.length === 10; } },
];

export function maskPii(input: string): MaskResult {
    let text = input;
    const counts: Partial<Record<PiiKind, number>> = {};
    for (const r of RULES) {
        text = text.replace(r.re, (m) => {
            if (r.accept && !r.accept(m)) return m;
            counts[r.kind] = (counts[r.kind] ?? 0) + 1;
            return `[${r.kind}]`;
        });
    }
    return { text, counts };
}

export function addCounts(a: Partial<Record<PiiKind, number>>, b: Partial<Record<PiiKind, number>>) {
    for (const [k, v] of Object.entries(b)) a[k as PiiKind] = (a[k as PiiKind] ?? 0) + (v ?? 0);
    return a;
}
