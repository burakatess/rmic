/**
 * @jest-environment node
 */
import JSZip from 'jszip';
import { readWorkbook, relativeTarget } from '@/lib/xlsx-io';

/** Notlu bir çalışma kitabı üretir, sonra openpyxl gibi tüm iç ilişki hedeflerini mutlak yazar. */
async function workbookWithAbsoluteTargets(): Promise<ArrayBuffer> {
    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('01 – Kontrol Girişi');
    ws.addRow(['İşlem Türü', 'Kontrol Tanımı']);
    ws.addRow(['EKLE', 'Yedekler günlük izlenir.']);
    ws.getCell('A1').note = 'EKLE veya GÜNCELLE';
    const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer() as ArrayBuffer);
    const absolute: Record<string, string> = {
        '_rels/.rels': '',
        'xl/_rels/workbook.xml.rels': 'xl/',
        'xl/worksheets/_rels/sheet1.xml.rels': 'xl/worksheets/',
    };
    for (const [name, base] of Object.entries(absolute)) {
        const xml = await zip.file(name)!.async('string');
        zip.file(name, xml.replace(/Target="([^"/][^"]*)"/g, (_m, rel: string) => {
            const parts = `${base}${rel}`.split('/');
            const out: string[] = [];
            for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
            return `Target="/${out.join('/')}"`;
        }));
    }
    return zip.generateAsync({ type: 'arraybuffer' });
}

describe('readWorkbook — mutlak ilişki hedefli dosyalar (openpyxl vb.)', () => {
    it('relativeTarget göreli yolu doğru üretir', () => {
        expect(relativeTarget('', '/xl/workbook.xml')).toBe('xl/workbook.xml');
        expect(relativeTarget('xl/', '/xl/worksheets/sheet1.xml')).toBe('worksheets/sheet1.xml');
        expect(relativeTarget('xl/worksheets/', '/xl/comments/comment1.xml')).toBe('../comments/comment1.xml');
    });

    it('ExcelJS tek başına açamadığı dosyayı onarıp okur; notlar ve değerler korunur', async () => {
        const buf = await workbookWithAbsoluteTargets();
        const ExcelJS = await import('exceljs');
        await expect(new ExcelJS.Workbook().xlsx.load(buf)).rejects.toThrow();

        const wb = await readWorkbook(buf);
        const ws = wb.getWorksheet('01 – Kontrol Girişi')!;
        expect(ws.getCell('B2').value).toBe('Yedekler günlük izlenir.');
        expect(String(ws.getCell('A1').note ? 'not var' : '')).toBe('not var');
    });

    it('openpyxl düzeni (xl/comments/comment1.xml): notlar atlanır, değerler okunur', async () => {
        const zip = await JSZip.loadAsync(await workbookWithAbsoluteTargets());
        const comments = Object.keys(zip.files).find(n => /^xl\/comments\d+\.xml$/.test(n))!;
        const vml = Object.keys(zip.files).find(n => /^xl\/drawings\/vmlDrawing\d+\.vml$/.test(n))!;
        zip.file('xl/comments/comment1.xml', await zip.file(comments)!.async('string')); zip.remove(comments);
        zip.file('xl/drawings/commentsDrawing1.vml', await zip.file(vml)!.async('string')); zip.remove(vml);
        const relsName = 'xl/worksheets/_rels/sheet1.xml.rels';
        const rels = (await zip.file(relsName)!.async('string'))
            .replace(`/${comments}`, '/xl/comments/comment1.xml').replace(`/${vml}`, '/xl/drawings/commentsDrawing1.vml');
        zip.file(relsName, rels);
        const buf = await zip.generateAsync({ type: 'arraybuffer' });
        const ExcelJS = await import('exceljs');
        await expect(new ExcelJS.Workbook().xlsx.load(buf)).rejects.toThrow();

        const ws = (await readWorkbook(buf)).getWorksheet('01 – Kontrol Girişi')!;
        expect(ws.getCell('A2').value).toBe('EKLE');
        expect(ws.getCell('B2').value).toBe('Yedekler günlük izlenir.');
    });

    it('gerçekten bozuk dosyada özgün hatayı fırlatır', async () => {
        await expect(readWorkbook(new TextEncoder().encode('bozuk').buffer as ArrayBuffer)).rejects.toThrow();
    });
});
