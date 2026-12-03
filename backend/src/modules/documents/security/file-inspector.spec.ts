import { inspectFile, sanitizeFileName, DEFAULT_INSPECT_LIMITS } from './file-inspector';
import { listZipEntries, readZipEntry } from './zip-reader';
import { buildDocx, buildZip } from '../testing/zip-builder';

const minimalPdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF');

describe('Doküman dosya denetimi', () => {
    it('geçerli DOCX/PDF/TXT kabul edilir; SHA-256 ve içerikten MIME üretilir', () => {
        const d = inspectFile(buildDocx([['Heading1', 'Amaç'], ['', 'Metin']]), 'politika.docx');
        expect(d).toMatchObject({ ok: true, kind: 'docx', extension: '.docx' });
        if (d.ok) expect(d.sha256).toMatch(/^[a-f0-9]{64}$/);
        expect(inspectFile(minimalPdf, 'a.pdf')).toMatchObject({ ok: true, kind: 'pdf', mimeType: 'application/pdf' });
        expect(inspectFile(Buffer.from('MADDE 1 - Amaç\nŞirket'), 'not.txt')).toMatchObject({ ok: true, kind: 'txt' });
    });

    it('uzantı ile içerik uyuşmazlığı reddedilir (magic byte)', () => {
        expect(inspectFile(Buffer.from('MZ\x90\x00 sahte exe'), 'rapor.pdf')).toMatchObject({ ok: false });
        expect(inspectFile(minimalPdf, 'rapor.docx')).toMatchObject({ ok: false, reason: expect.stringContaining('uyuşmuyor') });
        // geçerli ZIP ama Word değil (Excel gövdesi .docx adıyla)
        const xlsxLike = buildZip([{ name: '[Content_Types].xml', data: '<x/>' }, { name: 'xl/workbook.xml', data: '<x/>' }]);
        expect(inspectFile(xlsxLike, 'x.docx')).toMatchObject({ ok: false });
    });

    it('desteklenmeyen/eski biçimler açık gerekçeyle reddedilir', () => {
        expect(inspectFile(Buffer.from('x'), 'eski.doc')).toMatchObject({ ok: false, reason: expect.stringContaining('LibreOffice') });
        expect(inspectFile(Buffer.from('x'), 'makro.docm')).toMatchObject({ ok: false, reason: expect.stringContaining('Makro') });
        expect(inspectFile(Buffer.from('x'), 'virus.exe')).toMatchObject({ ok: false, reason: expect.stringContaining('Desteklenmeyen') });
        expect(inspectFile(Buffer.alloc(0), 'bos.txt')).toMatchObject({ ok: false, reason: 'Dosya boş.' });
    });

    it('boyut sınırı uygulanır', () => {
        const r = inspectFile(Buffer.alloc(2048, 0x41), 'buyuk.txt', { ...DEFAULT_INSPECT_LIMITS, maxBytes: 1024 });
        expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('boyutu') });
    });

    it('zip bomb: yüksek sıkıştırma oranı ve toplam açılmış boyut reddedilir', () => {
        const bomb = buildDocx([['', 'x']], [{ name: 'word/media/bomb.bin', data: Buffer.alloc(30 * 1024 * 1024, 0) }]);
        expect(bomb.length).toBeLessThan(200 * 1024);
        expect(inspectFile(bomb, 'bomb.docx')).toMatchObject({ ok: false, reason: expect.stringContaining('zip bomb') });
        // bildirilen boyutla gizlenmiş bomba: okuyucu gerçek açılma sınırını uygular
        const liar = buildZip([{ name: 'a.xml', data: Buffer.alloc(5 * 1024 * 1024, 0), fakeUncompressedSize: 10 }]);
        const e = listZipEntries(liar)[0];
        expect(() => readZipEntry(liar, e, 1024 * 1024)).toThrow(/zip bomb|boyut/);
    });

    it('yol kaçışı, şifreli girdi ve makro içeren OOXML reddedilir', () => {
        expect(inspectFile(buildDocx([['', 'x']], [{ name: '../../etc/passwd', data: 'x' }]), 'a.docx')).toMatchObject({ ok: false, reason: expect.stringContaining('yol') });
        expect(inspectFile(buildDocx([['', 'x']], [{ name: 'word/secret.xml', data: 'x', flags: 1 }]), 'a.docx')).toMatchObject({ ok: false, reason: expect.stringContaining('Şifreli') });
        expect(inspectFile(buildDocx([['', 'x']], [{ name: 'word/vbaProject.bin', data: 'x' }]), 'a.docx')).toMatchObject({ ok: false, reason: expect.stringContaining('Makro') });
    });

    it('tehlikeli PDF içerikleri reddedilir', () => {
        expect(inspectFile(Buffer.from('%PDF-1.7\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>'), 'a.pdf')).toMatchObject({ ok: false, reason: expect.stringContaining('JavaScript') });
        expect(inspectFile(Buffer.from('%PDF-1.7\n<< /Encrypt 5 0 R >>'), 'a.pdf')).toMatchObject({ ok: false, reason: expect.stringContaining('Şifreli') });
        expect(inspectFile(Buffer.from('%PDF-1.7\n<< /S /Launch /F (cmd.exe) >>'), 'a.pdf')).toMatchObject({ ok: false });
    });

    it('metin dosyası: UTF-8 dışı ve ikili içerik reddedilir', () => {
        expect(inspectFile(Buffer.from([0xff, 0xfe, 0x41]), 'a.txt')).toMatchObject({ ok: false, reason: expect.stringContaining('UTF-8') });
        expect(inspectFile(Buffer.from([0x41, 0x00, 0x42]), 'a.csv')).toMatchObject({ ok: false, reason: expect.stringContaining('ikili') });
    });

    it('dosya adı sanitize edilir (yol bileşeni, kontrol karakteri, gizli dosya)', () => {
        expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
        expect(sanitizeFileName('C:\\Users\\x\\rapor<1>.pdf')).toBe('rapor1.pdf');
        expect(sanitizeFileName('.htaccess')).toBe('htaccess');
        expect(sanitizeFileName('a\u0000b\u0007.txt')).toBe('ab.txt');
        expect(sanitizeFileName('')).toBe('dosya');
        expect(sanitizeFileName('x'.repeat(300) + '.docx').length).toBeLessThanOrEqual(180);
    });
});
