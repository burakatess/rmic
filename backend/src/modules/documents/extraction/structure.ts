import type { TextBlock } from './doc-extractor';

/**
 * Metin bloklarını bölüm yapısına göre parçalara ayırır (karşılaştırma ve arama girdisi).
 * Tanınan yapılar: Word başlık düzeyleri, "BİRİNCİ BÖLÜM", "MADDE 5", "3.2.1 Başlık",
 * "a)" alt bentleri. Her parça bir bölüm yolu (sectionPath) taşır; uzun bölümler paragraf
 * sınırından bölünür (aynı yol, ardışık sıra).
 */
export interface DocChunkDraft {
    seq: number;
    sectionPath: string | null;
    heading: string | null;
    page: number | null;
    text: string;
}

const ORDINALS = 'BİRİNCİ|İKİNCİ|ÜÇÜNCÜ|DÖRDÜNCÜ|BEŞİNCİ|ALTINCI|YEDİNCİ|SEKİZİNCİ|DOKUZUNCU|ONUNCU|ON BİRİNCİ|ON İKİNCİ';
const CHAPTER_RE = new RegExp(`^(${ORDINALS})\\s+(BÖLÜM|KISIM)\\b`, 'u');
const ARTICLE_RE = /^(?:MADDE|Madde)\s+(\d+[A-Za-z]?)\b\s*[-–—:.]?\s*(.*)$/u;
const NUMBERED_RE = /^(\d{1,3}(?:\.\d{1,3}){0,4})[.)]?\s+(\S.{0,150})$/u;
export const SUBITEM_RE = /^([a-zçğıöşü]|[ivx]{1,4})\)\s+/u;

export function normalizeText(s: string): string {
    return s.normalize('NFC').replace(/\u00ad/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
}

interface Heading { path: string; title: string; level: number }

export function detectHeading(block: TextBlock, chapter: string | null): Heading | null {
    const text = normalizeText(block.text);
    const ch = text.match(CHAPTER_RE);
    if (ch) return { path: `${ch[1]} ${ch[2]}`, title: text, level: 0 };
    const art = text.match(ARTICLE_RE);
    if (art) return { path: `${chapter ? chapter + ' / ' : ''}Madde ${art[1]}`, title: text, level: 1 };
    const num = text.match(NUMBERED_RE);
    // Numaralı satır: kısa olmalı (başlık); uzun numaralı paragraf başlık sayılmaz ama yolu yine taşır.
    if (num && text.length <= 160 && !/[.;:]$/.test(num[2])) return { path: num[1], title: text, level: num[1].split('.').length };
    if (block.headingLevel) return { path: text.slice(0, 80), title: text, level: block.headingLevel };
    return null;
}

export function buildChunks(blocks: TextBlock[], maxChars = 2000): DocChunkDraft[] {
    const out: DocChunkDraft[] = [];
    let chapter: string | null = null;
    let path: string | null = null;
    let heading: string | null = null;
    let buf: string[] = [];
    let page: number | null = null;
    let size = 0;

    const flush = () => {
        if (!buf.length) return;
        out.push({ seq: out.length, sectionPath: path, heading, page, text: buf.join('\n') });
        buf = []; size = 0; page = null;
    };

    for (const b of blocks) {
        const text = normalizeText(b.text);
        if (!text) continue;
        const h = detectHeading(b, chapter);
        if (h) {
            flush();
            if (h.level === 0) chapter = h.path;
            path = h.path;
            heading = h.title;
        }
        // Alt bentler (a), b), i)...) mevcut bölümde kalır — ayrı parça açmaz, yol değişmez.
        if (size + text.length + 1 > maxChars && buf.length) flush();
        if (page === null && b.page !== undefined) page = b.page;
        // Çok uzun tek paragraf: maxChars dilimlerine bölünür.
        if (text.length > maxChars) {
            for (let i = 0; i < text.length; i += maxChars) {
                buf.push(text.slice(i, i + maxChars));
                flush();
                if (b.page !== undefined) page = b.page;
            }
            continue;
        }
        buf.push(text);
        size += text.length + 1;
    }
    flush();
    return out;
}
