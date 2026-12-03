import { createServer, Server } from 'net';
import { AddressInfo } from 'net';
import { clamPing, clamScan, parseClamReply, ScannerUnavailableError } from './clamav.client';

/** clamd INSTREAM protokolünü taklit eden sahte sunucu: EICAR imzası içeren akışı "FOUND" döner. */
function fakeClamd(): Promise<{ server: Server; port: number; received: Buffer[] }> {
    const received: Buffer[] = [];
    return new Promise((resolve) => {
        const server = createServer((sock) => {
            let buf = Buffer.alloc(0);
            sock.on('data', (d) => {
                buf = Buffer.concat([buf, d]);
                if (buf.toString('latin1').startsWith('zPING\0')) { sock.end('PONG\0'); return; }
                if (!buf.toString('latin1').startsWith('zINSTREAM\0')) return;
                let p = 10; const parts: Buffer[] = [];
                while (p + 4 <= buf.length) {
                    const len = buf.readUInt32BE(p);
                    if (len === 0) {
                        const all = Buffer.concat(parts); received.push(all);
                        sock.end(all.toString('latin1').includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Win.Test.EICAR_HDB-1 FOUND\0' : 'stream: OK\0');
                        return;
                    }
                    if (p + 4 + len > buf.length) return;
                    parts.push(buf.subarray(p + 4, p + 4 + len)); p += 4 + len;
                }
            });
        });
        server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port, received }));
    });
}

describe('ClamAV istemcisi', () => {
    it('yanıt ayrıştırma: OK / FOUND / beklenmeyen', () => {
        expect(parseClamReply('stream: OK')).toEqual({ status: 'CLEAN' });
        expect(parseClamReply('stream: Eicar-Signature FOUND')).toEqual({ status: 'INFECTED', signature: 'Eicar-Signature' });
        expect(() => parseClamReply('INSTREAM size limit exceeded. ERROR')).toThrow(/boyut/);
        expect(() => parseClamReply('garip')).toThrow();
    });

    it('INSTREAM: parçalı gönderim, temiz ve zararlı ayrımı', async () => {
        const { server, port, received } = await fakeClamd();
        const opts = { host: '127.0.0.1', port, timeoutMs: 3000, chunkSize: 7 };
        try {
            expect(await clamPing(opts)).toBe(true);
            const clean = Buffer.from('MADDE 1 - temiz içerik '.repeat(20));
            expect(await clamScan(opts, clean)).toEqual({ status: 'CLEAN' });
            expect(received[0].equals(clean)).toBe(true);
            const eicar = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
            expect(await clamScan(opts, eicar)).toEqual({ status: 'INFECTED', signature: 'Win.Test.EICAR_HDB-1' });
        } finally {
            server.close();
        }
    });

    it('tarayıcı erişilemezse ScannerUnavailableError (dosya temiz sayılmaz)', async () => {
        const opts = { host: '127.0.0.1', port: 1, timeoutMs: 1000 };
        await expect(clamScan(opts, Buffer.from('x'))).rejects.toBeInstanceOf(ScannerUnavailableError);
        expect(await clamPing(opts)).toBe(false);
    });
});
