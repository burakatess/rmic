import { buildZip } from '../testing/zip-builder';
import { buildPreview, docxToPreview, parseCsvRows, textToPreview, topLevel, type PreviewPara, type PreviewTable } from './doc-preview';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const doc = (body: string) => `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz/></w:sectPr></w:body></w:document>`;
const p = (inner: string, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;
const r = (t: string, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;

const STYLES = `<w:styles ${W}>
  <w:style w:type="paragraph" w:styleId="Balk1"><w:name w:val="heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="KonuBal"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
</w:styles>`;
const NUMBERING = `<w:numbering ${W}>
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

describe('doc-preview: docx', () => {
    it('başlık (styles.xml adıyla), hizalama, kalın/italik/altı çizili/üstü çizili, değişiklik izi', () => {
        const xml = doc([
            p(r('Erişim Prosedürü'), '<w:pStyle w:val="KonuBal"/><w:jc w:val="center"/>'),
            p(r('MADDE 1 - Amaç'), '<w:pStyle w:val="Balk1"/>'),
            p(r('Talepler ') + r('5 iş günü', '<w:b/>') + r(' içinde ') + r('yanıtlanır', '<w:i/><w:u w:val="single"/>') + r(' eski', '<w:strike/>') + r(' değil', '<w:b w:val="0"/>')),
            p(r('Görünen') + '<w:del w:id="1"><w:r><w:delText>SİLİNEN</w:delText></w:r></w:del>' + '<w:ins w:id="2">' + r(' eklenen') + '</w:ins>'),
        ].join(''));
        const { blocks, truncated } = docxToPreview(xml, STYLES, null);
        expect(truncated).toBe(false);
        expect(blocks[0]).toEqual({ type: 'p', heading: 1, align: 'center', runs: [{ t: 'Erişim Prosedürü' }] });
        expect(blocks[1]).toMatchObject({ heading: 1, runs: [{ t: 'MADDE 1 - Amaç' }] });
        expect((blocks[2] as PreviewPara).runs).toEqual([
            { t: 'Talepler ' }, { t: '5 iş günü', b: true }, { t: ' içinde ' }, { t: 'yanıtlanır', i: true, u: true }, { t: ' eski', s: true }, { t: ' değil' },
        ]);
        expect((blocks[3] as PreviewPara).runs).toEqual([{ t: 'Görünen eklenen' }]);
    });

    it('numaralı ve madde imli listeler (numbering.xml), ardışık boş paragraflar teke iner', () => {
        const li = (t: string, numId: number, ilvl = 0) => p(r(t), `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);
        const { blocks } = docxToPreview(doc(li('Bir', 1) + li('Alt', 1, 1) + p('') + '<w:p/>' + p('') + li('Madde', 2) + p(r('Düz'), '<w:numPr><w:numId w:val="0"/></w:numPr>')), null, NUMBERING);
        expect(blocks.map(b => (b as PreviewPara).list ?? null)).toEqual([
            { level: 0, ordered: true }, { level: 1, ordered: false }, null, { level: 0, ordered: false }, null,
        ]);
    });

    it('tablo: satır/hücre, yatay birleştirme, dikey birleştirme devamı boş, iç içe tablo düzleşir', () => {
        const tc = (inner: string, tcPr = '') => `<w:tc>${tcPr ? `<w:tcPr>${tcPr}</w:tcPr>` : ''}${inner}</w:tc>`;
        const nested = `<w:tbl><w:tr>${tc(p(r('a')))}${tc(p(r('b')))}</w:tr></w:tbl>`;
        const tbl = `<w:tbl><w:tblPr/><w:tr>${tc(p(r('Başlık')), '<w:gridSpan w:val="2"/>')}</w:tr>`
            + `<w:tr>${tc(p(r('Sol')), '<w:vMerge w:val="restart"/>')}${tc(p(r('Sağ')) + nested)}</w:tr>`
            + `<w:tr>${tc(p(r('gizli')), '<w:vMerge/>')}${tc(p(r('Alt')))}</w:tr></w:tbl>`;
        const { blocks } = docxToPreview(doc(p(r('Önce')) + tbl + p(r('Sonra'))), null, null);
        expect(blocks.map(b => b.type)).toEqual(['p', 'table', 'p']);
        const t = blocks[1] as PreviewTable;
        expect(t.rows[0]).toEqual([{ colSpan: 2, paras: [{ type: 'p', runs: [{ t: 'Başlık' }] }] }]);
        expect(t.rows[1][1].paras.map(x => x.runs[0].t)).toEqual(['Sağ', 'a | b']);
        expect(t.rows[2][0]).toEqual({ paras: [] });
        expect(t.rows[2][1].paras[0].runs[0].t).toBe('Alt');
    });

    it('topLevel iç içe aynı adlı öğeleri derinlik sayarak ayırır; pPr/tblPr eşleşmez', () => {
        const els = topLevel(`<w:tbl><w:tblPr/><w:tr><w:tc><w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl><w:p><w:pPr/></w:p>`, ['p', 'tbl']);
        expect(els.map(e => e.name)).toEqual(['tbl', 'p']);
        expect(els[0].xml.endsWith('</w:tbl>')).toBe(true);
    });

    it('sınır: blok sayısı aşılınca kesilir ve işaretlenir; içerik işaretleme olarak yorumlanmaz', () => {
        const many = Array.from({ length: 30 }, (_, i) => p(r(`satır ${i} &lt;script&gt;alert(1)&lt;/script&gt;`))).join('');
        const { blocks, truncated } = docxToPreview(doc(many), null, null, { maxBlocks: 10, maxChars: 1e9, maxSheets: 1, maxRows: 1, maxCols: 1, maxCellChars: 1, maxTextLines: 1 });
        expect(blocks).toHaveLength(10);
        expect(truncated).toBe(true);
        expect((blocks[0] as PreviewPara).runs[0].t).toBe('satır 0 <script>alert(1)</script>'); // düz metin; arayüz metin düğümü olarak basar
    });

    it('buildPreview: gerçek .docx paketinden styles/numbering okunur', async () => {
        const buf = buildZip([
            { name: '[Content_Types].xml', data: '<Types/>' },
            { name: 'word/document.xml', data: doc(p(r('Başlık'), '<w:pStyle w:val="Balk1"/>') + p(r('Bir'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')) },
            { name: 'word/styles.xml', data: STYLES },
            { name: 'word/numbering.xml', data: NUMBERING },
        ]);
        const pv = await buildPreview(buf, 'docx');
        expect(pv).toMatchObject({ kind: 'docx', truncated: false, blocks: [{ heading: 1 }, { list: { level: 0, ordered: true } }] });
    });
});

describe('doc-preview: csv / metin / pdf', () => {
    it('CSV: tırnaklı alan, alan içi satır sonu, ";" ayraç tespiti, satır sınırı', () => {
        expect(parseCsvRows('Ad;Tutar\n"Kira; ofis";"1.250,00"\n\n"çok\nsatır";2', 10).rows).toEqual([['Ad', 'Tutar'], ['Kira; ofis', '1.250,00'], ['çok\nsatır', '2']]);
        expect(parseCsvRows('a,b\n1,2\n3,4\n5,6', 2)).toEqual({ rows: [['a', 'b'], ['1', '2']], truncated: true });
    });
    it('Markdown başlık ve liste; düz metin satırları korunur', () => {
        expect(textToPreview('# Başlık\n- bir\n2. iki\n\nmetin', 'md').blocks).toEqual([
            { text: 'Başlık', heading: 1 }, { text: 'bir', list: true }, { text: 'iki', list: true }, { text: '' }, { text: 'metin' },
        ]);
        expect(textToPreview('# değil\n  girintili', 'txt').blocks).toEqual([{ text: '# değil' }, { text: '  girintili' }]);
    });
    it('PDF yalnız sayfa sayısını bildirir (dosya ayrı uçtan, indirme izniyle)', async () => {
        expect(await buildPreview(Buffer.from('%PDF-1.4'), 'pdf', { pageCount: 3 })).toEqual({ kind: 'pdf', pageCount: 3 });
    });
});
