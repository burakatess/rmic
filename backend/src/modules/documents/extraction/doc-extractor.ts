import { loadWorkbook, sheetToCsv } from '../../../common/util/xlsx-read';
import { findEntry, listZipEntries, readZipEntry } from '../security/zip-reader';
import type { DocFileKind } from '../security/file-inspector';

// pdf-parse v2 — sayfa bazlı metin (pages[].num/text).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PDFParse } = require('pdf-parse') as {
    PDFParse: new (o: { data: Buffer }) => {
        getText(): Promise<{ text: string; total?: number; pages?: { num: number; text: string }[] }>;
        destroy(): Promise<void>;
    };
};

/**
 * Dokümandan yapısal metin blokları çıkarır. OCR yok: metin katmanı olmayan (taranmış) PDF
 * "metin bulunamadı" olarak işaretlenir — boş sonuç başarı gibi gösterilmez.
 */
export interface TextBlock {
    text: string;
    page?: number;
    /** Word başlık düzeyi (1..9) — biçimden geliyorsa. */
    headingLevel?: number;
}

export interface ExtractionResult {
    blocks: TextBlock[];
    pageCount?: number;
}

export class ExtractionError extends Error { }

export const XML_MAX = 50 * 1024 * 1024; // tek XML girdisi için gerçek açılma sınırı

export function decodeXml(s: string): string {
    return s
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&amp;/g, '&');
}

/** word/document.xml → paragraflar (başlık stili ve tablo hücreleri dahil). */
export function docxXmlToBlocks(xml: string): TextBlock[] {
    const blocks: TextBlock[] = [];
    const paras = xml.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) ?? [];
    for (const p of paras) {
        const parts: string[] = [];
        const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(p))) parts.push(m[1] !== undefined ? decodeXml(m[1]) : m[0] === '<w:tab/>' ? '\t' : '\n');
        const text = parts.join('').replace(/[ \t]+/g, ' ').trim();
        if (!text) continue;
        const style = p.match(/<w:pStyle w:val="([^"]+)"/)?.[1] ?? '';
        const outline = p.match(/<w:outlineLvl w:val="(\d)"/)?.[1];
        // İngilizce "Heading1" ve Türkçe Word "Balk1" (Başlık 1) stil kimlikleri.
        const hm = style.match(/^(?:Heading|Balk|Baslik|Başlık)(\d)$/i);
        const headingLevel = hm ? Number(hm[1]) : outline !== undefined ? Number(outline) + 1 : undefined;
        blocks.push(headingLevel ? { text, headingLevel } : { text });
    }
    return blocks;
}

export function pptxSlides(buf: Buffer): TextBlock[] {
    const entries = listZipEntries(buf);
    const slides = entries
        .map(e => ({ e, n: Number(e.name.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]) }))
        .filter(x => Number.isFinite(x.n) && x.n > 0)
        .sort((a, b) => a.n - b.n);
    const blocks: TextBlock[] = [];
    for (const { e, n } of slides) {
        const xml = readZipEntry(buf, e, XML_MAX).toString('utf8');
        const paras = xml.match(/<a:p>[\s\S]*?<\/a:p>/g) ?? [];
        let first = true;
        for (const p of paras) {
            const text = (p.match(/<a:t>([\s\S]*?)<\/a:t>/g) ?? []).map(t => decodeXml(t.replace(/<\/?a:t>/g, ''))).join('').trim();
            if (!text) continue;
            blocks.push(first ? { text, page: n, headingLevel: 1 } : { text, page: n });
            first = false;
        }
    }
    return blocks;
}

function plainBlocks(text: string): TextBlock[] {
    return text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(text => ({ text }));
}

function markdownBlocks(text: string): TextBlock[] {
    return plainBlocks(text).map(b => {
        const h = b.text.match(/^(#{1,6})\s+(.*)$/);
        return h ? { text: h[2].trim(), headingLevel: h[1].length } : b;
    });
}

export async function extractBlocks(buf: Buffer, kind: DocFileKind): Promise<ExtractionResult> {
    switch (kind) {
        case 'pdf': {
            const parser = new PDFParse({ data: buf });
            try {
                const r = await parser.getText();
                const pages = r.pages?.length ? r.pages : [{ num: 1, text: r.text ?? '' }];
                const blocks: TextBlock[] = [];
                for (const pg of pages) for (const line of (pg.text ?? '').split(/\r?\n/)) {
                    const t = line.replace(/\s+/g, ' ').trim();
                    if (t) blocks.push({ text: t, page: pg.num });
                }
                return { blocks, pageCount: r.total ?? pages.length };
            } finally {
                await parser.destroy().catch(() => undefined);
            }
        }
        case 'docx': {
            const entries = listZipEntries(buf);
            const doc = findEntry(entries, 'word/document.xml');
            if (!doc) throw new ExtractionError('Word belge gövdesi bulunamadı');
            return { blocks: docxXmlToBlocks(readZipEntry(buf, doc, XML_MAX).toString('utf8')) };
        }
        case 'pptx': {
            const blocks = pptxSlides(buf);
            return { blocks, pageCount: blocks.reduce((m, b) => Math.max(m, b.page ?? 0), 0) || undefined };
        }
        case 'xlsx': {
            const wb = await loadWorkbook(buf);
            const blocks: TextBlock[] = [];
            wb.eachSheet((ws) => {
                blocks.push({ text: ws.name, headingLevel: 1 });
                for (const line of sheetToCsv(ws).split(/\r?\n/)) if (line.replace(/[,;"\s]/g, '')) blocks.push({ text: line });
            });
            return { blocks };
        }
        case 'md':
            return { blocks: markdownBlocks(buf.toString('utf8')) };
        case 'txt':
        case 'csv':
            return { blocks: plainBlocks(buf.toString('utf8')) };
    }
}
