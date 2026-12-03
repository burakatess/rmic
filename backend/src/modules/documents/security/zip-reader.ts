import { inflateRawSync } from 'zlib';

/**
 * Bağımlılıksız, salt okunur ZIP merkez dizini okuyucusu (OOXML için).
 * Amaç: açmadan ÖNCE zip bomb / yol kaçışı / şifreli girdi denetimi ve tek girdiyi
 * GERÇEK boyut sınırıyla (zlib maxOutputLength) açma. Bildirilen boyutlara güvenilmez:
 * readEntry gerçek açılan bayt sayısını sınırlar.
 */
export interface ZipEntry {
    name: string;
    method: number;          // 0 = stored, 8 = deflate
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
    encrypted: boolean;
}

export class ZipFormatError extends Error { }

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

export function listZipEntries(buf: Buffer, maxEntries = 5000): ZipEntry[] {
    // EOCD: son 22 + 65535 (yorum) bayt içinde aranır.
    const min = Math.max(0, buf.length - 22 - 0xffff);
    let eocd = -1;
    for (let i = buf.length - 22; i >= min; i--) {
        if (buf.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    }
    if (eocd < 0) throw new ZipFormatError('ZIP dizini bulunamadı');
    const total = buf.readUInt16LE(eocd + 10);
    const cdSize = buf.readUInt32LE(eocd + 12);
    const cdOffset = buf.readUInt32LE(eocd + 16);
    if (total === 0xffff || cdOffset === 0xffffffff) throw new ZipFormatError('ZIP64 desteklenmiyor');
    if (total > maxEntries) throw new ZipFormatError(`ZIP girdi sayısı sınırı aşıldı (${total})`);
    if (cdOffset + cdSize > buf.length) throw new ZipFormatError('ZIP dizini dosya dışına taşıyor');

    const out: ZipEntry[] = [];
    let p = cdOffset;
    for (let n = 0; n < total; n++) {
        if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) throw new ZipFormatError('Bozuk ZIP dizini');
        const flags = buf.readUInt16LE(p + 8);
        const method = buf.readUInt16LE(p + 10);
        const compressedSize = buf.readUInt32LE(p + 20);
        const uncompressedSize = buf.readUInt32LE(p + 24);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const localHeaderOffset = buf.readUInt32LE(p + 42);
        const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
        out.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset, encrypted: (flags & 0x1) === 1 });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
}

/** Tek girdiyi açar; açılan veri `maxBytes`'ı aşarsa hata (zip bomb'a karşı gerçek sınır). */
export function readZipEntry(buf: Buffer, entry: ZipEntry, maxBytes: number): Buffer {
    const p = entry.localHeaderOffset;
    if (p + 30 > buf.length || buf.readUInt32LE(p) !== LOC_SIG) throw new ZipFormatError('Bozuk ZIP yerel başlığı');
    if (entry.encrypted) throw new ZipFormatError('Şifreli ZIP girdisi');
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const start = p + 30 + nameLen + extraLen;
    const end = start + entry.compressedSize;
    if (end > buf.length) throw new ZipFormatError('ZIP girdisi dosya dışına taşıyor');
    const data = buf.subarray(start, end);
    if (entry.method === 0) {
        if (data.length > maxBytes) throw new ZipFormatError('ZIP girdisi boyut sınırını aşıyor');
        return Buffer.from(data);
    }
    if (entry.method !== 8) throw new ZipFormatError(`Desteklenmeyen sıkıştırma yöntemi (${entry.method})`);
    try {
        return inflateRawSync(data, { maxOutputLength: maxBytes });
    } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|too large/i.test(String((e as Error)?.message))) {
            throw new ZipFormatError('ZIP girdisi açıldığında boyut sınırını aşıyor (zip bomb şüphesi)');
        }
        throw new ZipFormatError('ZIP girdisi açılamadı');
    }
}

export function findEntry(entries: ZipEntry[], name: string): ZipEntry | undefined {
    return entries.find(e => e.name === name);
}
