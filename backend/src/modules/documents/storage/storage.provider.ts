import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { isAbsolute, join, relative, resolve, sep } from 'path';

/**
 * Doküman dosya deposu soyutlaması. Dosya içeriği veritabanında tutulmaz.
 * Bölgeler: QUARANTINE (taranmamış/zararlı) ve CLEAN (temiz — indirme/karşılaştırma yalnız buradan).
 * Anahtarlar backend üretir (rastgele), kullanıcı girdisi içermez; yine de her erişimde biçim ve
 * kök dizin dışına çıkmama denetlenir (yol kaçışı).
 * S3/MinIO: aynı arayüzle `S3Storage` eklenir (DOCUMENT_STORAGE_DRIVER=s3) — bu kurulumda yapılandırılmadı.
 */
export type StorageZone = 'QUARANTINE' | 'CLEAN';

export interface StorageProvider {
    readonly driver: string;
    newKey(): string;
    put(zone: StorageZone, key: string, data: Buffer): Promise<void>;
    get(zone: StorageZone, key: string): Promise<Buffer>;
    move(key: string, from: StorageZone, to: StorageZone): Promise<void>;
    delete(zone: StorageZone, key: string): Promise<void>;
    exists(zone: StorageZone, key: string): Promise<boolean>;
}

export const STORAGE_PROVIDER = Symbol('DOCUMENT_STORAGE_PROVIDER');

const KEY_RE = /^\d{4}\/\d{2}\/[a-f0-9]{40}$/;

export function assertStorageKey(key: string): void {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz depolama anahtarı');
}

export class LocalDiskStorage implements StorageProvider {
    readonly driver = 'local';
    private readonly root: string;

    constructor(root: string) {
        this.root = resolve(root);
    }

    newKey(now = new Date()): string {
        const y = now.getUTCFullYear();
        const m = String(now.getUTCMonth() + 1).padStart(2, '0');
        return `${y}/${m}/${randomBytes(20).toString('hex')}`;
    }

    private path(zone: StorageZone, key: string): string {
        assertStorageKey(key);
        const dir = zone === 'CLEAN' ? 'clean' : 'quarantine';
        const p = resolve(this.root, dir, key);
        const rel = relative(this.root, p);
        if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) throw new Error('Depolama yolu kök dışında');
        return p;
    }

    async put(zone: StorageZone, key: string, data: Buffer): Promise<void> {
        const p = this.path(zone, key);
        await fs.mkdir(join(p, '..'), { recursive: true, mode: 0o750 });
        // wx: var olan dosyanın üzerine yazılmaz (anahtar çakışması = hata).
        await fs.writeFile(p, data, { flag: 'wx', mode: 0o640 });
    }

    async get(zone: StorageZone, key: string): Promise<Buffer> {
        return fs.readFile(this.path(zone, key));
    }

    async move(key: string, from: StorageZone, to: StorageZone): Promise<void> {
        if (from === to) return;
        const src = this.path(from, key);
        const dst = this.path(to, key);
        await fs.mkdir(join(dst, '..'), { recursive: true, mode: 0o750 });
        await fs.rename(src, dst);
    }

    async delete(zone: StorageZone, key: string): Promise<void> {
        await fs.rm(this.path(zone, key), { force: true });
    }

    async exists(zone: StorageZone, key: string): Promise<boolean> {
        try {
            await fs.access(this.path(zone, key));
            return true;
        } catch {
            return false;
        }
    }
}
