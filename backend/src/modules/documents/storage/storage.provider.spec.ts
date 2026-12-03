import { mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assertStorageKey, LocalDiskStorage } from './storage.provider';

describe('Yerel disk depolama', () => {
    let root: string;
    beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'docstore-')); });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('karantina → temiz taşıma; aynı anahtara üzerine yazma yok', async () => {
        const s = new LocalDiskStorage(root);
        const key = s.newKey(new Date('2026-12-03T10:00:00Z'));
        expect(key).toMatch(/^2026\/12\/[a-f0-9]{40}$/);
        await s.put('QUARANTINE', key, Buffer.from('veri'));
        await expect(s.put('QUARANTINE', key, Buffer.from('baska'))).rejects.toThrow();
        expect(await s.exists('CLEAN', key)).toBe(false);
        await s.move(key, 'QUARANTINE', 'CLEAN');
        expect(await s.exists('QUARANTINE', key)).toBe(false);
        expect((await s.get('CLEAN', key)).toString()).toBe('veri');
        expect(existsSync(join(root, 'clean', key))).toBe(true);
        await s.delete('CLEAN', key);
        expect(await s.exists('CLEAN', key)).toBe(false);
    });

    it('anahtar biçimi zorunlu — yol kaçışı denemeleri reddedilir', async () => {
        const s = new LocalDiskStorage(root);
        for (const bad of ['../../etc/passwd', '2026/12/../../x', '/abs/path', '2026/12/ABC', '2026/12/' + 'g'.repeat(40)]) {
            expect(() => assertStorageKey(bad)).toThrow();
            await expect(s.get('CLEAN', bad)).rejects.toThrow('Geçersiz depolama anahtarı');
        }
    });
});
