import ExcelJS from 'exceljs';
import { extractBlocks } from '../../extraction/doc-extractor';
import { listZipEntries, readZipEntry } from '../../security/zip-reader';
import { buildReportModel, reportFileName, sanitizeCell, type RawAiRun, type RawChange, type RawComparison } from './report-model';
import { escapeHtml, renderHtml } from './render-html';
import { renderXlsx } from './render-xlsx';
import { renderDocx } from './render-docx';
import { pdfFontsAvailable, pdfSafe, renderPdf } from './render-pdf';

const person = { firstName: 'Çağrı', lastName: 'Işıkoğlu' };
const comparison = (o: Partial<RawComparison> = {}): RawComparison => ({
    code: 'CMP-2026-0007', mode: 'HYBRID', status: 'DONE', sourceLabel: 'Erişim Yönetimi v1', targetLabel: 'Erişim Yönetimi v2',
    classification: 'INTERNAL', contentPurgedAt: null, createdAt: new Date('2026-12-04T07:00:00Z'), finishedAt: new Date('2026-12-04T07:00:05Z'),
    createdBy: person,
    summary: { modified: 1, added: 1, removed: 1, moved: 0, unchanged: 2, sourceSections: 4, targetSections: 4, similarity: 0.82, signals: { DEADLINE_CHANGE: 1 } },
    ...o,
});
const change = (o: Partial<RawChange>): RawChange => ({
    seq: 0, kind: 'MODIFIED', sourcePath: 'Madde 2', sourceHeading: null, sourceText: null, targetPath: 'Madde 2', targetHeading: null, targetText: null,
    similarity: null, signals: [], signalDetail: null, review: 'OPEN', reviewNote: null, reviewedAt: null, reviewedBy: null,
    aiSeverity: null, aiCategory: null, aiExplanation: null, aiQuote: null, aiQuoteVerified: null, ...o,
});
const changes: RawChange[] = [
    change({ seq: 0, kind: 'UNCHANGED', sourceText: 'aynı metin', targetText: 'aynı metin' }),
    change({
        seq: 1, sourceText: 'Hesaplar 30 gün içinde gözden geçirilir.', targetText: 'Hesaplar 15 iş günü içinde gözden geçirilir.', similarity: 0.7,
        signals: ['DEADLINE_CHANGE'], signalDetail: { deadlines: { removed: ['30 gün'], added: ['15 iş günü'] } },
        review: 'CONFIRMED', reviewNote: 'Süre kısaldı, prosedür güncellenmeli', reviewedAt: new Date('2026-12-04T08:00:00Z'), reviewedBy: person,
        aiSeverity: 'HIGH', aiCategory: 'DEADLINE', aiExplanation: 'Gözden geçirme süresi kısaldı.', aiQuote: '15 iş günü', aiQuoteVerified: true,
    }),
    change({ seq: 2, kind: 'ADDED', sourcePath: null, targetPath: 'Madde 3', targetText: '=HYPERLINK("http://kötü.example","tıkla") <script>alert(1)</script>',
        aiSeverity: 'LOW', aiCategory: 'OTHER', aiExplanation: 'Yeni madde.', aiQuote: 'olmayan alıntı', aiQuoteVerified: false }),
    change({ seq: 3, kind: 'REMOVED', sourcePath: 'Madde 4', targetPath: null, sourceText: 'Eski şartlar ğüşıöç.' }),
];
const doneRun: RawAiRun = {
    status: 'DONE', model: 'meta/llama-test', external: true, sentChanges: 3, skippedChanges: 0, maskedCounts: { EPOSTA: 2, TCKN: 0 }, rejected: 1,
    summary: 'Süre kısaldı; yeni madde eklendi.', error: null, createdAt: new Date('2026-12-04T07:10:00Z'), finishedAt: new Date('2026-12-04T07:10:30Z'),
};
const build = (o: { c?: Partial<RawComparison>; ch?: RawChange[]; runs?: RawAiRun[]; limits?: { maxChanges?: number; maxTextChars?: number } } = {}) =>
    buildReportModel({ comparison: comparison(o.c), changes: o.ch ?? changes, aiRuns: o.runs ?? [doneRun], generatedBy: person, generatedAt: new Date('2026-12-04T09:00:00Z'), limits: o.limits });

describe('report model', () => {
    it('değişmeyen bölümler hariç; etiketler, sinyal ayrıntısı, değerlendirme ve AI önerisi', () => {
        const m = build();
        expect(m.marking).toBe('GİZLİLİK SINIFI: KURUM İÇİ');
        expect(m.changes.map(c => c.seq)).toEqual([1, 2, 3]);
        expect(m.changes.map(c => c.no)).toEqual([2, 3, 4]);
        expect(build({ ch: [change({ seq: 4, sourcePath: null, targetPath: null, targetText: 'x' })] }).changes[0].location).toBe('Bölüm 5');
        expect(m.changes[0]).toMatchObject({
            kindLabel: 'Değişti', similarity: '%70', signals: ['Süre değişikliği'], signalDetails: ['Süre: 30 gün → 15 iş günü'],
            review: 'Önemli', reviewNote: 'Süre kısaldı, prosedür güncellenmeli', reviewedBy: 'Çağrı Işıkoğlu · 04.12.2026 11:00',
            ai: { severity: 'Yüksek önem', category: 'Süre', quoteStatus: 'Alıntı metinde bulundu' },
        });
        expect(m.changes[1].ai?.quoteStatus).toBe('Uyarı: alıntı metinde bulunamadı');
        expect(m.changes[1].before).toBeNull();
        expect(m.changes[2].after).toBeNull();
        expect(m.ai).toMatchObject({ performed: true, model: 'meta/llama-test', masked: '2 e-posta', rejected: 1 });
        expect(m.ai.endpoint).toContain('Harici');
        expect(m.summaryRows).toContainEqual(['Değerlendirilen değişiklik', '1 / 3']);
        expect(m.signalRows).toEqual([['Süre değişikliği', '1']]);
        expect(m.createdBy).toBe('Çağrı Işıkoğlu');
    });

    it('AI yapılmadıysa sebep yazılır ve değişikliklere AI önerisi eklenmez', () => {
        expect(build({ runs: [] }).ai.note).toContain('başlatılmadı');
        expect(build({ runs: [] }).changes.every(c => c.ai === null)).toBe(true);
        expect(build({ runs: [], c: { classification: 'CONFIDENTIAL' } }).ai.note).toContain('hiçbir yapay zekâ modeline gönderilmez');
        expect(build({ runs: [{ ...doneRun, status: 'FAILED', error: 'Sağlayıcıya ulaşılamadı' }] }).ai.note).toContain('Sağlayıcıya ulaşılamadı');
    });

    it('sınırlar: fazla değişiklik ve uzun metin sayılarak kısaltılır; içeriği silinmiş karşılaştırma notu', () => {
        const m = build({ limits: { maxChanges: 2, maxTextChars: 10 } });
        expect(m.changes).toHaveLength(2);
        expect(m.omittedChanges).toBe(1);
        expect(m.truncatedTexts).toBeGreaterThan(0);
        expect(m.changes[0].before).toMatch(/^Hesaplar 3 …\[kısaltıldı/);
        expect(build({ c: { contentPurgedAt: new Date('2026-12-05T00:00:00Z') } }).purgedNote).toContain('silindi');
    });

    it('dosya adı ve hücre temizliği', () => {
        expect(reportFileName('CMP-2026-0007', 'pdf')).toBe('CMP-2026-0007-karsilastirma-raporu.pdf');
        expect(sanitizeCell('=SUM(A1)')).toBe("'=SUM(A1)");
        for (const s of ['+1', '-1', '@x', '\tx']) expect(sanitizeCell(s).startsWith("'")).toBe(true);
        expect(sanitizeCell('Normal metin')).toBe('Normal metin');
    });
});

describe('report renderers', () => {
    const m = build();

    it('HTML: kaçırılmış, betiksiz, gizlilik işareti başta ve sonda', () => {
        const html = renderHtml(m).toString('utf8');
        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html.match(/GİZLİLİK SINIFI: KURUM İÇİ/g)).toHaveLength(2);
        expect(html).toContain("default-src 'none'");
        expect(html).toContain('Gözden geçirme süresi kısaldı.');
        expect(html).toContain('Uyarı: alıntı metinde bulunamadı');
        expect(escapeHtml('"a" & \'b\'')).toBe('&quot;a&quot; &amp; &#39;b&#39;');
    });

    it('XLSX: iki sayfa, formül yok, enjeksiyon metni ön ekli, başlık/altlıkta işaret', async () => {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await renderXlsx(m) as unknown as ExcelJS.Buffer);
        expect(wb.worksheets.map(w => w.name)).toEqual(['Özet', 'Değişiklikler']);
        const ch = wb.getWorksheet('Değişiklikler')!;
        expect(ch.getCell('A1').value).toBe('GİZLİLİK SINIFI: KURUM İÇİ');
        expect(ch.headerFooter.oddHeader).toContain('GİZLİLİK SINIFI');
        const values: unknown[] = [];
        ch.eachRow(r => r.eachCell(c => values.push(c.value)));
        expect(values.some(v => typeof v === 'object' && v !== null && 'formula' in (v as object))).toBe(false);
        expect(values).toContain('\'=HYPERLINK("http://kötü.example","tıkla") <script>alert(1)</script>');
        expect(values).toContain('Yüksek önem');
        expect(ch.rowCount).toBe(2 + 3);
    });

    it('DOCX: geçerli dosya; Türkçe metin, işaret ve AI önerisi okunabiliyor', async () => {
        const buf = await renderDocx(m);
        expect(buf.subarray(0, 2).toString()).toBe('PK');
        const text = (await extractBlocks(buf, 'docx')).blocks.map(b => b.text).join('\n');
        expect(text).toContain('Doküman Karşılaştırma Raporu');
        // Gizlilik işareti her sayfanın üst ve alt bilgisinde
        const entries = listZipEntries(buf);
        const part = (re: RegExp) => entries.filter(en => re.test(en.name)).map(en => readZipEntry(buf, en, 1e6).toString('utf8')).join('');
        expect(part(/^word\/header\d*\.xml$/)).toContain('GİZLİLİK SINIFI: KURUM İÇİ');
        expect(part(/^word\/footer\d*\.xml$/)).toContain('GİZLİLİK SINIFI: KURUM İÇİ');
        expect(part(/^word\/document\.xml$/)).toContain('w:tblGrid');
        expect(text).toContain('Eski şartlar ğüşıöç.');
        expect(text).toContain('AI önerisi · Yüksek önem · Süre');
    });

    (pdfFontsAvailable() ? it : it.skip)('PDF: Noto Sans gömülü; Türkçe metin ve her sayfada işaret', async () => {
        const many = Array.from({ length: 40 }, (_, i) => change({ seq: i + 1, sourceText: `Madde ${i} eski metin şğüıöç `.repeat(8), targetText: `Madde ${i} yeni metin ŞĞÜİÖÇ `.repeat(8) }));
        const buf = await renderPdf(build({ ch: many }));
        expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
        expect(buf.toString('latin1')).toContain('NotoSans');
        const r = await extractBlocks(buf, 'pdf');
        expect(r.pageCount).toBeGreaterThan(1);
        const pages = new Map<number, string>();
        for (const b of r.blocks) pages.set(b.page ?? 0, `${pages.get(b.page ?? 0) ?? ''}\n${b.text}`);
        for (const t of pages.values()) expect(t).toContain('GİZLİLİK SINIFI: KURUM İÇİ');
        const all = [...pages.values()].join('\n');
        expect(all).toContain('Doküman Karşılaştırma Raporu');
        expect(all).toContain('yeni metin ŞĞÜİÖÇ');
        expect(all).toMatch(/Sayfa 1 \/ \d+/);
        expect(all).toMatch(/#2\s+Değişti/);
    });

    it('PDF: yazı tipinde olmayan semboller ASCII karşılığıyla çizilir', () => {
        expect(pdfSafe('Süre: 30 gün → 15 gün ✓')).toBe('Süre: 30 gün -> 15 gün +');
    });

    it('PDF: yazı tipi yoksa açık hata', () => {
        expect(() => renderPdf(m, '/olmayan/dizin')).toThrow('PDF yazı tipi bulunamadı');
    });
});
