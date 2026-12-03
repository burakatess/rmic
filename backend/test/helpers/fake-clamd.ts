import { AddressInfo, createServer, Server } from 'net';

/**
 * Testler için clamd INSTREAM taklidi. EICAR test imzası içeren akışa "FOUND", diğerlerine "OK" döner.
 * Gerçek ClamAV entegrasyonu ayrıca canlı konteynerle doğrulanır (docs/dokuman-yonetimi).
 */
export const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export async function startFakeClamd(): Promise<{ server: Server; port: number; scans: number }> {
    const state = { server: null as unknown as Server, port: 0, scans: 0 };
    state.server = createServer((sock) => {
        let buf = Buffer.alloc(0);
        sock.on('error', () => undefined);
        sock.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            const head = buf.toString('latin1');
            if (head.startsWith('zPING\0')) { sock.end('PONG\0'); return; }
            if (head.startsWith('zVERSION\0')) { sock.end('ClamAV 1.4.0/fake\0'); return; }
            if (!head.startsWith('zINSTREAM\0')) return;
            let p = 10; const parts: Buffer[] = [];
            while (p + 4 <= buf.length) {
                const len = buf.readUInt32BE(p);
                if (len === 0) {
                    state.scans++;
                    const all = Buffer.concat(parts).toString('latin1');
                    sock.end(all.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Win.Test.EICAR_HDB-1 FOUND\0' : 'stream: OK\0');
                    return;
                }
                if (p + 4 + len > buf.length) return;
                parts.push(buf.subarray(p + 4, p + 4 + len)); p += 4 + len;
            }
        });
    });
    await new Promise<void>((r) => state.server.listen(0, '127.0.0.1', () => r()));
    state.port = (state.server.address() as AddressInfo).port;
    return state;
}
