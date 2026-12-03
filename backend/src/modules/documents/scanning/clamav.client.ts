import { Socket } from 'net';

/**
 * clamd INSTREAM istemcisi (TCP). Bağımlılıksız.
 * Protokol: "zINSTREAM\0" → [4 bayt uzunluk (big-endian) + veri]* → 4 bayt 0 → yanıt
 * ("stream: OK" | "stream: <imza> FOUND" | "... ERROR").
 * clamd erişilemezse ScannerUnavailableError fırlatılır — dosya "temiz" SAYILMAZ, karantinada bekler.
 */
export type ScanVerdict = { status: 'CLEAN' } | { status: 'INFECTED'; signature: string };

export class ScannerUnavailableError extends Error { }
export class ScannerError extends Error { }

export interface ClamAvOptions {
    host: string;
    port: number;
    timeoutMs: number;
    chunkSize?: number;
}

function exchange(opts: ClamAvOptions, write: (s: Socket) => void): Promise<string> {
    return new Promise((resolvePromise, reject) => {
        const socket = new Socket();
        const chunks: Buffer[] = [];
        let settled = false;
        const done = (err: Error | null, value?: string) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            if (err) reject(err); else resolvePromise(value ?? '');
        };
        socket.setTimeout(opts.timeoutMs, () => done(new ScannerUnavailableError('Virüs tarayıcı zaman aşımı')));
        socket.once('error', (e: NodeJS.ErrnoException) => done(new ScannerUnavailableError(`Virüs tarayıcıya bağlanılamadı (${e.code ?? 'hata'})`)));
        socket.on('data', (d) => chunks.push(d));
        socket.once('end', () => done(null, Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim()));
        socket.connect(opts.port, opts.host, () => write(socket));
    });
}

export async function clamPing(opts: ClamAvOptions): Promise<boolean> {
    try {
        const r = await exchange(opts, (s) => s.end('zPING\0'));
        return r === 'PONG';
    } catch {
        return false;
    }
}

export async function clamVersion(opts: ClamAvOptions): Promise<string | null> {
    try {
        return (await exchange(opts, (s) => s.end('zVERSION\0'))) || null;
    } catch {
        return null;
    }
}

export async function clamScan(opts: ClamAvOptions, data: Buffer): Promise<ScanVerdict> {
    const chunkSize = opts.chunkSize ?? 64 * 1024;
    const reply = await exchange(opts, (s) => {
        s.write('zINSTREAM\0');
        for (let i = 0; i < data.length; i += chunkSize) {
            const part = data.subarray(i, i + chunkSize);
            const len = Buffer.alloc(4);
            len.writeUInt32BE(part.length, 0);
            s.write(len);
            s.write(part);
        }
        s.end(Buffer.alloc(4));
    });
    return parseClamReply(reply);
}

export function parseClamReply(reply: string): ScanVerdict {
    const r = reply.trim();
    if (/:\s*OK$/.test(r)) return { status: 'CLEAN' };
    const found = r.match(/:\s*(.+)\s+FOUND$/);
    if (found) return { status: 'INFECTED', signature: found[1].trim().slice(0, 200) };
    if (/size limit exceeded/i.test(r)) throw new ScannerError('Dosya virüs tarayıcının boyut sınırını aşıyor');
    throw new ScannerError('Virüs tarayıcı beklenmeyen yanıt verdi');
}
