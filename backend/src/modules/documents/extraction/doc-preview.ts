import { cellText, loadWorkbook } from '../../../common/util/xlsx-read';
import { findEntry, listZipEntries, readZipEntry } from '../security/zip-reader';
import type { DocFileKind } from '../security/file-inspector';
import { ExtractionError, XML_MAX, decodeXml, pptxSlides } from './doc-extractor';

/**
 * Uygulama içi doküman görünümü (orijinal biçime yakın). Dosya HTML'e çevrilmez: yapısal JSON
 * (paragraf / başlık / liste / tablo / kalın-italik) üretilir ve arayüzde React öğeleriyle çizilir —
 * dokümandaki hiçbir içerik işaretleme olarak yorumlanmaz (XSS yüzeyi yok, ek kütüphane yok).
 * PDF tarayıcının kendi görüntüleyicisinde gösterilir (ayrı uç, indirme izni ister).
 * Görseller, şekiller, metin kutuları, üst/alt bilgi ve dipnotlar bu görünümde yer almaz.
 */

export interface PreviewRun { t: string; b?: true; i?: true; u?: true; s?: true }
export interface PreviewPara {
    type: 'p';
    runs: PreviewRun[];
    heading?: number;
    list?: { level: number; ordered: boolean };
    align?: 'center' | 'right' | 'justify';
}
export interface PreviewCell { paras: PreviewPara[]; colSpan?: number }
export interface PreviewTable { type: 'table'; rows: PreviewCell[][] }
export type PreviewBlock = PreviewPara | PreviewTable;

export interface PreviewSheet { name: string; hidden?: true; rows: string[][]; rowNumbers: number[]; truncatedRows: boolean; truncatedCols: boolean }

export type DocPreview =
    | { kind: 'pdf'; pageCount: number | null }
    | { kind: 'docx'; blocks: PreviewBlock[]; truncated: boolean }
    | { kind: 'sheet'; sheets: PreviewSheet[]; truncated: boolean }
    | { kind: 'slides'; slides: { no: number; title: string | null; lines: string[] }[] }
    | { kind: 'text'; format: 'txt' | 'md'; blocks: { text: string; heading?: number; list?: boolean }[]; truncated: boolean };

export const PREVIEW_LIMITS = {
    maxBlocks: 5000,
    maxChars: 1_500_000,
    maxSheets: 20,
    maxRows: 500,
    maxCols: 50,
    maxCellChars: 1000,
    maxTextLines: 20000,
};

// ---------- DOCX ----------

interface El { name: string; xml: string }

/**
 * Üst düzey `w:p` / `w:tbl` / `w:tr` / `w:tc` öğelerini iç içe geçmeyi sayarak ayırır
 * (tembel düzenli ifade iç içe tabloda ilk kapanışta keserdi). `w:pPr`, `w:tblPr` vb. eşleşmez.
 */
export function topLevel(xml: string, names: string[]): El[] {
    const out: El[] = [];
    const re = /<(\/?)w:(p|tbl|tr|tc)(?=[\s>/])[^>]*?(\/?)>/g;
    const stack: string[] = [];
    let start = -1;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml))) {
        const [tok, close, name, self] = m;
        if (close) {
            // Kapanış: eşleşen açılışa kadar yığından çıkar (bozuk XML'de sessizce toparlanır).
            const idx = stack.lastIndexOf(name);
            if (idx === -1) continue;
            stack.length = idx;
            if (stack.length === 0 && start >= 0) {
                out.push({ name, xml: xml.slice(start, m.index + tok.length) });
                start = -1;
            }
        } else if (self) {
            if (stack.length === 0 && names.includes(name)) out.push({ name, xml: '' });
        } else {
            // Beklenmeyen üst düzey öğe (start = -1): içi atlanır ama derinlik izlenir.
            if (stack.length === 0) start = names.includes(name) ? m.index : -1;
            stack.push(name);
        }
    }
    return out;
}

const inner = (xml: string) => xml.replace(/^<[^>]*>/, '').replace(/<\/[^>]*>$/, '');
const on = (props: string, tag: string) => new RegExp(`<w:${tag}(?:\\s+w:val="(?!0"|false"|none")[^"]*")?\\s*/>`).test(props);

interface DocxContext { headingByStyle: Map<string, number>; orderedByNum: Map<string, Map<number, boolean>> }

/** styles.xml: stil kimliği → başlık düzeyi ("heading 1", "Title"; Türkçe Word kimlikleri dahil). */
export function headingStyles(stylesXml: string | null): Map<string, number> {
    const map = new Map<string, number>();
    if (!stylesXml) return map;
    for (const s of stylesXml.match(/<w:style\b[\s\S]*?<\/w:style>/g) ?? []) {
        const id = s.match(/w:styleId="([^"]+)"/)?.[1];
        const name = s.match(/<w:name w:val="([^"]+)"/)?.[1] ?? '';
        if (!id) continue;
        const h = name.match(/^heading (\d)$/i);
        if (h) map.set(id, Number(h[1]));
        else if (/^title$/i.test(name)) map.set(id, 1);
        else if (/^subtitle$/i.test(name)) map.set(id, 2);
    }
    return map;
}

/** numbering.xml: numId → (düzey → sıralı mı). Madde imi ("bullet") sırasız sayılır. */
export function listFormats(numberingXml: string | null): Map<string, Map<number, boolean>> {
    const out = new Map<string, Map<number, boolean>>();
    if (!numberingXml) return out;
    const abstract = new Map<string, Map<number, boolean>>();
    for (const a of numberingXml.match(/<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g) ?? []) {
        const id = a.match(/w:abstractNumId="(\d+)"/)?.[1];
        if (!id) continue;
        const lv = new Map<number, boolean>();
        for (const l of a.match(/<w:lvl\b[\s\S]*?<\/w:lvl>/g) ?? []) {
            const i = Number(l.match(/w:ilvl="(\d+)"/)?.[1] ?? 0);
            const fmt = l.match(/<w:numFmt w:val="([^"]+)"/)?.[1] ?? 'decimal';
            lv.set(i, fmt !== 'bullet' && fmt !== 'none');
        }
        abstract.set(id, lv);
    }
    for (const n of numberingXml.match(/<w:num\b[^>]*w:numId="\d+"[\s\S]*?<\/w:num>/g) ?? []) {
        const numId = n.match(/w:numId="(\d+)"/)?.[1];
        const absId = n.match(/<w:abstractNumId w:val="(\d+)"/)?.[1];
        if (numId && absId && abstract.has(absId)) out.set(numId, abstract.get(absId)!);
    }
    return out;
}

function parsePara(xml: string, ctx: DocxContext): PreviewPara {
    const pPr = xml.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] ?? '';
    const para: PreviewPara = { type: 'p', runs: [] };
    const style = pPr.match(/<w:pStyle w:val="([^"]+)"/)?.[1] ?? '';
    const outline = pPr.match(/<w:outlineLvl w:val="(\d)"/)?.[1];
    const styleFallback = style.match(/^(?:Heading|Balk|Baslik|Başlık)(\d)$/i);
    const heading = ctx.headingByStyle.get(style) ?? (styleFallback ? Number(styleFallback[1]) : outline !== undefined ? Number(outline) + 1 : undefined);
    if (heading && heading >= 1 && heading <= 6) para.heading = heading;
    const numId = pPr.match(/<w:numId w:val="(\d+)"/)?.[1];
    if (numId && numId !== '0') {
        const level = Math.min(Number(pPr.match(/<w:ilvl w:val="(\d+)"/)?.[1] ?? 0), 8);
        para.list = { level, ordered: ctx.orderedByNum.get(numId)?.get(level) ?? false };
    }
    const jc = pPr.match(/<w:jc w:val="([^"]+)"/)?.[1];
    if (jc === 'center') para.align = 'center';
    else if (jc === 'right' || jc === 'end') para.align = 'right';
    else if (jc === 'both' || jc === 'distribute') para.align = 'justify';

    for (const r of xml.match(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g) ?? []) {
        const rPr = r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? '';
        let t = '';
        const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>|<w:cr\/>/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(r))) t += m[1] !== undefined ? decodeXml(m[1]) : m[0] === '<w:tab/>' ? '\t' : '\n';
        if (!t) continue;
        const run: PreviewRun = { t };
        if (on(rPr, 'b')) run.b = true;
        if (on(rPr, 'i')) run.i = true;
        if (on(rPr, 'u')) run.u = true;
        if (on(rPr, 'strike') || on(rPr, 'dstrike')) run.s = true;
        const last = para.runs[para.runs.length - 1];
        if (last && last.b === run.b && last.i === run.i && last.u === run.u && last.s === run.s) last.t += t;
        else para.runs.push(run);
    }
    return para;
}

const paraText = (p: PreviewPara) => p.runs.map(r => r.t).join('');

/** Hücre içindeki iç içe tablo düz paragraflara indirgenir (satır başına " | " ile birleşik). */
function cellParas(tcXml: string, ctx: DocxContext): PreviewPara[] {
    const out: PreviewPara[] = [];
    for (const el of topLevel(inner(tcXml), ['p', 'tbl'])) {
        if (el.name === 'p') out.push(parsePara(el.xml, ctx));
        else for (const tr of topLevel(inner(el.xml), ['tr'])) {
            const line = topLevel(inner(tr.xml), ['tc']).map(tc => cellParas(tc.xml, ctx).map(paraText).join(' ').trim()).join(' | ');
            if (line.replace(/[|\s]/g, '')) out.push({ type: 'p', runs: [{ t: line }] });
        }
    }
    return out;
}

function parseTable(xml: string, ctx: DocxContext): PreviewTable {
    const rows: PreviewCell[][] = [];
    for (const tr of topLevel(inner(xml), ['tr'])) {
        const cells: PreviewCell[] = [];
        for (const tc of topLevel(inner(tr.xml), ['tc'])) {
            const tcPr = tc.xml.match(/<w:tcPr>[\s\S]*?<\/w:tcPr>/)?.[0] ?? '';
            const span = Number(tcPr.match(/<w:gridSpan w:val="(\d+)"/)?.[1] ?? 1);
            // Dikey birleştirmenin devam hücresi boş gösterilir (içerik ilk hücrede).
            const merged = /<w:vMerge\s*\/>|<w:vMerge w:val="continue"/.test(tcPr);
            const cell: PreviewCell = { paras: merged ? [] : cellParas(tc.xml, ctx) };
            if (span > 1) cell.colSpan = Math.min(span, 63);
            cells.push(cell);
        }
        if (cells.length) rows.push(cells);
    }
    return { type: 'table', rows };
}

export function docxToPreview(documentXml: string, stylesXml: string | null, numberingXml: string | null, limits = PREVIEW_LIMITS): { blocks: PreviewBlock[]; truncated: boolean } {
    const ctx: DocxContext = { headingByStyle: headingStyles(stylesXml), orderedByNum: listFormats(numberingXml) };
    const body = documentXml.match(/<w:body>([\s\S]*)<\/w:body>/)?.[1] ?? '';
    // Silinmiş değişiklik izleri, alan kodları, çizimler ve alternatif içerik görünüme alınmaz.
    const clean = body
        .replace(/<w:del\b[\s\S]*?<\/w:del>/g, '')
        .replace(/<mc:AlternateContent>[\s\S]*?<\/mc:AlternateContent>/g, '')
        .replace(/<w:drawing>[\s\S]*?<\/w:drawing>/g, '')
        .replace(/<w:pict>[\s\S]*?<\/w:pict>/g, '')
        .replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, '');
    const blocks: PreviewBlock[] = [];
    let chars = 0;
    let truncated = false;
    let prevEmpty = false;
    for (const el of topLevel(clean, ['p', 'tbl'])) {
        if (blocks.length >= limits.maxBlocks || chars >= limits.maxChars) { truncated = true; break; }
        if (el.name === 'p') {
            const p = el.xml ? parsePara(el.xml, ctx) : { type: 'p' as const, runs: [] };
            const len = paraText(p).length;
            if (!len) { if (prevEmpty) continue; prevEmpty = true; } else prevEmpty = false;
            chars += len;
            blocks.push(p);
        } else {
            const t = parseTable(el.xml, ctx);
            chars += t.rows.reduce((s, r) => s + r.reduce((a, c) => a + c.paras.reduce((x, p) => x + paraText(p).length, 0), 0), 0);
            blocks.push(t);
            prevEmpty = false;
        }
    }
    while (blocks.length && blocks[blocks.length - 1].type === 'p' && !(blocks[blocks.length - 1] as PreviewPara).runs.length) blocks.pop();
    return { blocks, truncated };
}

// ---------- CSV / metin ----------

/** RFC-4180 satır ayrıştırıcı; ayraç ilk satırdan seçilir (Türkçe Excel ';' kullanır). */
export function parseCsvRows(text: string, maxRows: number): { rows: string[][]; truncated: boolean } {
    const src = text.replace(/^\uFEFF/, '');
    const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
    const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
    const rows: string[][] = [];
    let field = '', row: string[] = [], inQ = false;
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (inQ) {
            if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQ = false; } else field += ch;
        } else if (ch === '"') inQ = true;
        else if (ch === sep) { row.push(field); field = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && src[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.some(v => v !== '')) rows.push(row);
            row = [];
            if (rows.length > maxRows) break;
        } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); if (row.some(v => v !== '')) rows.push(row); }
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
}

function clipRow(cells: string[], limits: typeof PREVIEW_LIMITS) {
    return cells.slice(0, limits.maxCols).map(c => (c.length > limits.maxCellChars ? `${c.slice(0, limits.maxCellChars)}…` : c));
}

export function textToPreview(text: string, format: 'txt' | 'md', limits = PREVIEW_LIMITS): Extract<DocPreview, { kind: 'text' }> {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const truncated = lines.length > limits.maxTextLines;
    const blocks: { text: string; heading?: number; list?: boolean }[] = [];
    for (const raw of lines.slice(0, limits.maxTextLines)) {
        const line = raw.replace(/\s+$/, '');
        if (format === 'md') {
            const h = line.match(/^(#{1,6})\s+(.*)$/);
            if (h) { blocks.push({ text: h[2].trim(), heading: h[1].length }); continue; }
            const li = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
            if (li) { blocks.push({ text: li[1], list: true }); continue; }
        }
        blocks.push({ text: line });
    }
    return { kind: 'text', format, blocks, truncated };
}

// ---------- Giriş noktası ----------

export async function buildPreview(buf: Buffer, kind: DocFileKind, opts: { pageCount?: number | null; limits?: typeof PREVIEW_LIMITS } = {}): Promise<DocPreview> {
    const limits = opts.limits ?? PREVIEW_LIMITS;
    switch (kind) {
        case 'pdf':
            return { kind: 'pdf', pageCount: opts.pageCount ?? null };
        case 'docx': {
            const entries = listZipEntries(buf);
            const doc = findEntry(entries, 'word/document.xml');
            if (!doc) throw new ExtractionError('Word belge gövdesi bulunamadı');
            const read = (name: string) => { const e = findEntry(entries, name); return e ? readZipEntry(buf, e, XML_MAX).toString('utf8') : null; };
            return { kind: 'docx', ...docxToPreview(readZipEntry(buf, doc, XML_MAX).toString('utf8'), read('word/styles.xml'), read('word/numbering.xml'), limits) };
        }
        case 'xlsx': {
            const wb = await loadWorkbook(buf);
            const sheets: PreviewSheet[] = [];
            let truncated = false;
            wb.eachSheet((ws) => {
                if (sheets.length >= limits.maxSheets) { truncated = true; return; }
                const rows: string[][] = [];
                const rowNumbers: number[] = [];
                let truncatedRows = false;
                let truncatedCols = false;
                ws.eachRow({ includeEmpty: false }, (row, n) => {
                    if (rows.length >= limits.maxRows) { truncatedRows = true; return; }
                    const cells: string[] = [];
                    for (let c = 1; c <= row.cellCount; c++) cells.push(cellText(row.getCell(c).value));
                    while (cells.length && cells[cells.length - 1] === '') cells.pop();
                    if (!cells.length) return;
                    if (cells.length > limits.maxCols) truncatedCols = true;
                    rows.push(clipRow(cells, limits));
                    rowNumbers.push(n);
                });
                const s: PreviewSheet = { name: ws.name, rows, rowNumbers, truncatedRows, truncatedCols };
                if (ws.state && ws.state !== 'visible') s.hidden = true;
                sheets.push(s);
            });
            return { kind: 'sheet', sheets, truncated };
        }
        case 'csv': {
            const { rows, truncated } = parseCsvRows(buf.toString('utf8'), limits.maxRows);
            const truncatedCols = rows.some(r => r.length > limits.maxCols);
            return { kind: 'sheet', truncated: false, sheets: [{ name: 'CSV', rows: rows.map(r => clipRow(r, limits)), rowNumbers: rows.map((_, i) => i + 1), truncatedRows: truncated, truncatedCols }] };
        }
        case 'pptx': {
            const bySlide = new Map<number, { title: string | null; lines: string[] }>();
            for (const b of pptxSlides(buf)) {
                const no = b.page ?? 0;
                const s = bySlide.get(no) ?? { title: null, lines: [] };
                if (b.headingLevel === 1 && s.title === null) s.title = b.text; else s.lines.push(b.text);
                bySlide.set(no, s);
            }
            return { kind: 'slides', slides: [...bySlide.entries()].sort((a, b) => a[0] - b[0]).map(([no, s]) => ({ no, ...s })) };
        }
        case 'md':
        case 'txt':
            return textToPreview(buf.toString('utf8'), kind);
    }
}
