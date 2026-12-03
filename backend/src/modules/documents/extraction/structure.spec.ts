import { buildChunks, detectHeading, normalizeText } from './structure';
import { docxXmlToBlocks, extractBlocks } from './doc-extractor';
import { buildDocx, buildZip } from '../testing/zip-builder';

describe('Doküman yapısı ve metin çıkarma', () => {
    it('Türkçe mevzuat başlıkları tanınır: BÖLÜM, MADDE, numaralı başlık', () => {
        expect(detectHeading({ text: 'BİRİNCİ BÖLÜM Amaç, Kapsam' }, null)?.path).toBe('BİRİNCİ BÖLÜM');
        expect(detectHeading({ text: 'MADDE 5 – Bilgi güvenliği' }, 'BİRİNCİ BÖLÜM')?.path).toBe('BİRİNCİ BÖLÜM / Madde 5');
        expect(detectHeading({ text: '3.2 Erişim Yönetimi' }, null)?.path).toBe('3.2');
        // uzun ve noktalı numaralı cümle başlık sayılmaz
        expect(detectHeading({ text: '1. Şirket tüm kullanıcıları yılda bir kez gözden geçirir.' }, null)).toBeNull();
        expect(detectHeading({ text: 'Giriş', headingLevel: 1 }, null)?.path).toBe('Giriş');
    });

    it('bölümler ayrı parçalara ayrılır, uzun bölüm bölünür, sıra korunur', () => {
        const blocks = [
            { text: 'MADDE 1 - Amaç' }, { text: 'Bu politikanın amacı erişimi düzenlemektir.' },
            { text: 'MADDE 2 - Kapsam' }, { text: 'a) Tüm çalışanlar' }, { text: 'b) Tedarikçiler' },
            { text: 'MADDE 3 - Uzun' }, ...Array.from({ length: 30 }, (_, i) => ({ text: `Satır ${i} `.repeat(10) })),
        ];
        const chunks = buildChunks(blocks, 500);
        expect(chunks[0]).toMatchObject({ seq: 0, sectionPath: 'Madde 1' });
        const m2 = chunks.filter(c => c.sectionPath === 'Madde 2');
        expect(m2).toHaveLength(1);
        expect(m2[0].text).toContain('b) Tedarikçiler');
        expect(chunks.filter(c => c.sectionPath === 'Madde 3').length).toBeGreaterThan(1);
        expect(chunks.every(c => c.text.length <= 500)).toBe(true);
        expect(chunks.map(c => c.seq)).toEqual(chunks.map((_, i) => i));
    });

    it('metin normalizasyonu: yumuşak tire, akıllı tırnak, boşluk', () => {
        expect(normalizeText('Gü\u00advenlik  \u201cpolitika\u201d \u2018x\u2019')).toBe('Güvenlik "politika" \'x\'');
    });

    it('DOCX: başlık stilleri (İngilizce/Türkçe) ve XML varlıkları çözülür', async () => {
        const xml = '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Balk1"/></w:pPr><w:r><w:t>Amaç &amp; Kapsam</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Metin </w:t></w:r><w:r><w:t>devam</w:t></w:r></w:p></w:body></w:document>';
        expect(docxXmlToBlocks(xml)).toEqual([{ text: 'Amaç & Kapsam', headingLevel: 1 }, { text: 'Metin devam' }]);
        const r = await extractBlocks(buildDocx([['Heading1', 'Giriş'], ['', 'MADDE 1 - Amaç'], ['', 'Bu bir test metnidir.']]), 'docx');
        expect(r.blocks.map(b => b.text)).toEqual(['Giriş', 'MADDE 1 - Amaç', 'Bu bir test metnidir.']);
    });

    it('PPTX slaytları sırayla, Markdown başlıkları ve düz metin çıkarılır', async () => {
        const slide = (t: string) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p><a:p><a:r><a:t>Ayrıntı ${t}</a:t></a:r></a:p></p:sld>`;
        const pptx = buildZip([{ name: '[Content_Types].xml', data: '<x/>' }, { name: 'ppt/presentation.xml', data: '<x/>' }, { name: 'ppt/slides/slide2.xml', data: slide('İki') }, { name: 'ppt/slides/slide1.xml', data: slide('Bir') }]);
        const p = await extractBlocks(pptx, 'pptx');
        expect(p.blocks.map(b => [b.text, b.page])).toEqual([['Bir', 1], ['Ayrıntı Bir', 1], ['İki', 2], ['Ayrıntı İki', 2]]);
        expect(p.pageCount).toBe(2);
        const md = await extractBlocks(Buffer.from('# Başlık\n\nparagraf\n## Alt'), 'md');
        expect(md.blocks).toEqual([{ text: 'Başlık', headingLevel: 1 }, { text: 'paragraf' }, { text: 'Alt', headingLevel: 2 }]);
        const txt = await extractBlocks(Buffer.from('\uFEFFsatır 1\r\n\r\nsatır 2'), 'txt');
        expect(txt.blocks.map(b => b.text)).toEqual(['satır 1', 'satır 2']);
    });
});
