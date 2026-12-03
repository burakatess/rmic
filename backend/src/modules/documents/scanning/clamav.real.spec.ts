import { clamPing, clamScan, clamVersion } from './clamav.client';
import { buildDocx } from '../testing/zip-builder';

/**
 * GERÇEK clamd entegrasyon testi — yalnız CLAMAV_REAL_PORT verilirse çalışır (CI'da atlanır).
 *   CLAMAV_REAL_PORT=13310 npx jest clamav.real
 */
const port = Number(process.env.CLAMAV_REAL_PORT);
const run = Number.isFinite(port) && port > 0 ? describe : describe.skip;

run('ClamAV (gerçek clamd)', () => {
    const o = { host: process.env.CLAMAV_REAL_HOST ?? '127.0.0.1', port, timeoutMs: 30000 };
    jest.setTimeout(60000);

    it('PING/VERSION, temiz DOCX, EICAR ve parçalı büyük akış', async () => {
        expect(await clamPing(o)).toBe(true);
        expect(await clamVersion(o)).toMatch(/ClamAV/);
        expect(await clamScan(o, buildDocx([['', 'MADDE 1 - temiz içerik']]))).toEqual({ status: 'CLEAN' });
        const eicar = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
        const r = await clamScan(o, eicar);
        expect(r.status).toBe('INFECTED');
        expect(await clamScan({ ...o, chunkSize: 8192 }, Buffer.alloc(2 * 1024 * 1024, 65))).toEqual({ status: 'CLEAN' });
    });
});
