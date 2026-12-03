import { extname } from 'path';
import { createHash } from 'crypto';
import { findEntry, listZipEntries, ZipEntry, ZipFormatError } from './zip-reader';

/**
 * Yüklenen dosyanın İÇERİK denetimi (uzantı/MIME başlığına güvenilmez).
 * Sıra: uzantı beyaz listesi → boyut → magic byte → türe özgü yapı denetimi
 * (OOXML: zip bomb, yol kaçışı, şifreleme, makro; PDF: gömülü JavaScript/başlatma/şifreleme;
 * metin: geçerli UTF-8, NUL yok). Başarısızlıkta kullanıcıya okunur Türkçe gerekçe döner.
 */
export type DocFileKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'txt' | 'md' | 'csv';

export const SUPPORTED_EXTENSIONS: Record<string, { kind: DocFileKind; mime: string }> = {
    '.pdf': { kind: 'pdf', mime: 'application/pdf' },
    '.docx': { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    '.xlsx': { kind: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    '.pptx': { kind: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    '.txt': { kind: 'txt', mime: 'text/plain' },
    '.md': { kind: 'md', mime: 'text/markdown' },
    '.csv': { kind: 'csv', mime: 'text/csv' },
};

/** Bilinen ama bu kurulumda işlenemeyen türler — açık gerekçeyle reddedilir. */
const UNSUPPORTED_REASONS: Record<string, string> = {
    '.doc': 'Eski Word (.doc) biçimi desteklenmiyor: dönüştürücü (LibreOffice) kurulu değil. Dosyayı .docx olarak kaydedip yükleyin.',
    '.xls': 'Eski Excel (.xls) biçimi desteklenmiyor. Dosyayı .xlsx olarak kaydedip yükleyin.',
    '.ppt': 'Eski PowerPoint (.ppt) biçimi desteklenmiyor. Dosyayı .pptx olarak kaydedip yükleyin.',
    '.docm': 'Makro içeren Word dosyaları kabul edilmez.',
    '.xlsm': 'Makro içeren Excel dosyaları kabul edilmez.',
    '.pptm': 'Makro içeren PowerPoint dosyaları kabul edilmez.',
};

export interface InspectLimits {
    maxBytes: number;
    zipMaxEntries: number;
    zipMaxTotalUncompressed: number;
    zipMaxRatio: number;
}

export const DEFAULT_INSPECT_LIMITS: InspectLimits = {
    maxBytes: 10 * 1024 * 1024,
    zipMaxEntries: 2000,
    zipMaxTotalUncompressed: 200 * 1024 * 1024,
    zipMaxRatio: 200,
};

export interface InspectOk {
    ok: true;
    kind: DocFileKind;
    extension: string;
    mimeType: string;
    sha256: string;
    safeName: string;
}
export interface InspectFail { ok: false; reason: string }
export type InspectResult = InspectOk | InspectFail;

/** Görüntüleme için güvenli dosya adı: yol bileşenleri, kontrol karakterleri ve tehlikeli işaretler atılır. */
export function sanitizeFileName(original: string): string {
    const base = String(original ?? '').split(/[\\/]/).pop() ?? '';
    // eslint-disable-next-line no-control-regex -- kasıtlı: kontrol karakterleri temizlenir
    let s = base.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/^\.+/, '').trim();
    if (s.length > 180) {
        const ext = extname(s).slice(0, 10);
        s = s.slice(0, 180 - ext.length) + ext;
    }
    return s || 'dosya';
}

export function sha256(buf: Buffer): string {
    return createHash('sha256').update(buf).digest('hex');
}

const fail = (reason: string): InspectFail => ({ ok: false, reason });

function inspectOoxml(buf: Buffer, kind: 'docx' | 'xlsx' | 'pptx', limits: InspectLimits): string | null {
    if (!(buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)) return 'Dosya içeriği uzantısıyla uyuşmuyor (Office Open XML bekleniyordu).';
    let entries: ZipEntry[];
    try {
        entries = listZipEntries(buf, limits.zipMaxEntries);
    } catch (e) {
        return e instanceof ZipFormatError ? `Dosya yapısı geçersiz: ${e.message}` : 'Dosya yapısı okunamadı.';
    }
    let total = 0;
    for (const e of entries) {
        if (e.encrypted) return 'Şifreli/parola korumalı Office dosyaları kabul edilmez.';
        if (e.name.includes('..') || e.name.startsWith('/') || e.name.includes('\\') || /^[a-zA-Z]:/.test(e.name)) return 'Dosya içinde geçersiz yol bulundu (yol kaçışı denemesi).';
        total += e.uncompressedSize;
        if (e.uncompressedSize > 1024 * 1024 && e.compressedSize > 0 && e.uncompressedSize / e.compressedSize > limits.zipMaxRatio) {
            return 'Sıkıştırma oranı olağan dışı yüksek (zip bomb şüphesi).';
        }
        if (/vbaProject\.bin$/i.test(e.name) || /activeX/i.test(e.name)) return 'Makro veya ActiveX içeren Office dosyaları kabul edilmez.';
    }
    if (total > limits.zipMaxTotalUncompressed) return 'Dosyanın açılmış boyutu sınırı aşıyor (zip bomb şüphesi).';
    if (!findEntry(entries, '[Content_Types].xml')) return 'Geçerli bir Office Open XML dosyası değil.';
    const main = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' }[kind];
    if (!findEntry(entries, main)) return 'Dosya içeriği uzantısıyla uyuşmuyor.';
    return null;
}

function inspectPdf(buf: Buffer): string | null {
    if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return 'Dosya içeriği uzantısıyla uyuşmuyor (PDF bekleniyordu).';
    const s = buf.toString('latin1');
    if (/\/Encrypt\b/.test(s)) return 'Şifreli/parola korumalı PDF kabul edilmez (metin çıkarılamaz).';
    if (/\/(JavaScript|JS)\b/.test(s)) return 'Gömülü JavaScript içeren PDF kabul edilmez.';
    if (/\/Launch\b/.test(s)) return 'Dış program başlatma eylemi içeren PDF kabul edilmez.';
    if (/\/EmbeddedFile\b/.test(s)) return 'Gömülü dosya içeren PDF kabul edilmez.';
    return null;
}

function inspectText(buf: Buffer): string | null {
    if (buf.includes(0)) return 'Metin dosyası ikili veri içeriyor.';
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
        return 'Metin dosyası UTF-8 kodlamasında değil. Dosyayı UTF-8 olarak kaydedip yükleyin.';
    }
    return null;
}

export function inspectFile(buf: Buffer, originalName: string, limits: InspectLimits = DEFAULT_INSPECT_LIMITS): InspectResult {
    const safeName = sanitizeFileName(originalName);
    const ext = extname(safeName).toLowerCase();
    if (UNSUPPORTED_REASONS[ext]) return fail(UNSUPPORTED_REASONS[ext]);
    const spec = SUPPORTED_EXTENSIONS[ext];
    if (!spec) return fail(`Desteklenmeyen dosya türü: ${ext || '(uzantısız)'}. İzin verilenler: ${Object.keys(SUPPORTED_EXTENSIONS).join(', ')}`);
    if (!buf || buf.length === 0) return fail('Dosya boş.');
    if (buf.length > limits.maxBytes) return fail(`Dosya boyutu sınırı aşıyor (en fazla ${Math.round(limits.maxBytes / 1024 / 1024)} MB).`);

    let problem: string | null;
    switch (spec.kind) {
        case 'pdf': problem = inspectPdf(buf); break;
        case 'docx': case 'xlsx': case 'pptx': problem = inspectOoxml(buf, spec.kind, limits); break;
        default: problem = inspectText(buf);
    }
    if (problem) return fail(problem);
    return { ok: true, kind: spec.kind, extension: ext, mimeType: spec.mime, sha256: sha256(buf), safeName };
}
