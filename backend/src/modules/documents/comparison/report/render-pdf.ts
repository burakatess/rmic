import { existsSync } from 'fs';
import { join } from 'path';
import PDFDocument from 'pdfkit';
import { formatDateTime, type ComparisonReportModel, type ReportChange } from './report-model';

/**
 * PDF: pdfkit + depo içindeki Noto Sans (OFL). Türkçe karakterler gömülü yazı tipiyle çizilir;
 * yerleşik Helvetica ç/ğ/ı/ş karakterlerini desteklemediği için yazı tipi yoksa üretim açık hatayla durur.
 */
export function fontDir(): string {
    return process.env.REPORT_FONT_DIR ?? join(process.cwd(), 'assets', 'fonts');
}

export function pdfFontsAvailable(dir = fontDir()): boolean {
    return existsSync(join(dir, 'NotoSans-Regular.ttf')) && existsSync(join(dir, 'NotoSans-Bold.ttf'));
}

/**
 * Gömülü Noto Sans'ta olmayan rapor sembolleri ASCII karşılığıyla çizilir (aksi halde boş kutu çıkar).
 * Doküman metninde yazı tipinin kapsamadığı karakterler (ör. CJK) kutu olarak görünebilir — bilinen sınır.
 */
const GLYPH_FALLBACK: [RegExp, string][] = [[/→/g, '->'], [/✓/g, '+'], [/▲/g, '^'], [/▼/g, 'v']];
export const pdfSafe = (s: string) => GLYPH_FALLBACK.reduce((acc, [re, to]) => acc.replace(re, to), s);

function deepSafe<T>(v: T): T {
    if (typeof v === 'string') return pdfSafe(v) as T;
    if (Array.isArray(v)) return v.map(deepSafe) as T;
    if (v && typeof v === 'object' && !(v instanceof Date)) {
        return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, deepSafe(x)])) as T;
    }
    return v;
}

const KIND_COLOR: Record<string, string> = { ADDED: '#166534', REMOVED: '#991B1B', MODIFIED: '#92400E', MOVED: '#1E40AF' };
const MARGIN = 50;

export function renderPdf(model: ComparisonReportModel, dir = fontDir()): Promise<Buffer> {
    const m = deepSafe(model);
    if (!pdfFontsAvailable(dir)) throw new Error(`PDF yazı tipi bulunamadı (${dir}); NotoSans-Regular.ttf ve NotoSans-Bold.ttf gerekli`);
    const doc = new PDFDocument({
        size: 'A4', bufferPages: true, margins: { top: MARGIN + 14, bottom: MARGIN + 14, left: MARGIN, right: MARGIN },
        info: { Title: `${m.code} ${m.title}`, Author: 'RMIC GRC', Subject: m.marking, Creator: 'RMIC GRC' },
    });
    doc.registerFont('R', join(dir, 'NotoSans-Regular.ttf'));
    doc.registerFont('B', join(dir, 'NotoSans-Bold.ttf'));
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve, reject) => {
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
    });

    const W = doc.page.width - MARGIN * 2;
    const ensure = (h: number) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage(); };
    const text = (s: string, o: { font?: 'R' | 'B'; size?: number; color?: string; indent?: number; gap?: number } = {}) => {
        doc.font(o.font ?? 'R').fontSize(o.size ?? 9.5).fillColor(o.color ?? '#1F2937');
        doc.text(s, MARGIN + (o.indent ?? 0), doc.y, { width: W - (o.indent ?? 0) });
        if (o.gap) doc.moveDown(o.gap);
    };
    const heading = (s: string) => {
        ensure(40);
        doc.moveDown(0.6);
        text(s, { font: 'B', size: 12.5 });
        const y = doc.y + 2;
        doc.moveTo(MARGIN, y).lineTo(MARGIN + W, y).lineWidth(0.6).strokeColor('#D1D5DB').stroke();
        doc.y = y + 5;
    };
    const kv = (rows: [string, string][]) => {
        const kw = W * 0.34;
        for (const [k, v] of rows) {
            doc.font('R').fontSize(9.5);
            const hv = doc.heightOfString(v || '—', { width: W - kw - 8 });
            ensure(Math.max(hv, 12) + 4);
            const y = doc.y;
            doc.font('B').fontSize(9.5).fillColor('#374151').text(k, MARGIN, y, { width: kw - 6 });
            const yk = doc.y;
            doc.font('R').fontSize(9.5).fillColor('#1F2937').text(v || '—', MARGIN + kw, y, { width: W - kw });
            doc.y = Math.max(yk, doc.y) + 3;
        }
    };
    const box = (s: string, fill: string, stroke: string) => {
        doc.font('R').fontSize(9.5);
        const h = doc.heightOfString(s, { width: W - 16 }) + 12;
        ensure(Math.min(h, 200));
        const y = doc.y;
        if (y + h <= doc.page.height - doc.page.margins.bottom) {
            doc.rect(MARGIN, y, W, h).fillAndStroke(fill, stroke);
        }
        doc.fillColor('#1F2937').text(s, MARGIN + 8, y + 6, { width: W - 16 });
        doc.y = Math.max(doc.y, y + h) + 6;
    };

    const change = (ch: ReportChange) => {
        ensure(60);
        doc.font('B').fontSize(10).fillColor('#111827').text(`#${ch.no}  `, MARGIN, doc.y, { continued: true })
            .fillColor(KIND_COLOR[ch.kind] ?? '#111827').text(`${ch.kindLabel}  `, { continued: true })
            .fillColor('#111827').text(ch.location, { width: W });
        const meta = [`Benzerlik ${ch.similarity}`, ...(ch.signals.length ? [ch.signals.join(', ')] : [])].join('  ·  ');
        text(meta, { size: 8.5, color: '#6B7280' });
        doc.moveDown(0.2);
        text('Önce (kaynak)', { font: 'B', size: 8.5, color: '#6B7280' });
        text(ch.before ?? '—', { size: 9, indent: 8, color: ch.before == null ? '#9CA3AF' : '#1F2937' });
        doc.moveDown(0.2);
        text('Sonra (hedef)', { font: 'B', size: 8.5, color: '#6B7280' });
        text(ch.after ?? '—', { size: 9, indent: 8, color: ch.after == null ? '#9CA3AF' : '#1F2937' });
        if (ch.signalDetails.length) { doc.moveDown(0.2); text(`Sinyal ayrıntısı: ${ch.signalDetails.join(' · ')}`, { size: 8.5 }); }
        doc.moveDown(0.2);
        text(`Değerlendirme: ${ch.review}${ch.reviewedBy ? ` (${ch.reviewedBy})` : ''}${ch.reviewNote ? ` — ${ch.reviewNote}` : ''}`, { size: 8.5 });
        if (ch.ai) {
            doc.moveDown(0.3);
            box([`AI önerisi · ${ch.ai.severity} · ${ch.ai.category}`, ch.ai.explanation, ...(ch.ai.quote ? [`Dayanak: "${ch.ai.quote}" — ${ch.ai.quoteStatus}`] : [])].join('\n'), '#EEF2FF', '#C7D2FE');
        }
        doc.moveDown(0.4);
        const y = doc.y;
        doc.moveTo(MARGIN, y).lineTo(MARGIN + W, y).lineWidth(0.4).strokeColor('#E5E7EB').stroke();
        doc.y = y + 6;
    };

    // --- içerik ---
    text(m.title, { font: 'B', size: 18 });
    text(m.code, { color: '#6B7280', gap: 0.3 });
    heading('Karşılaştırma bilgileri');
    kv([
        ['Kaynak (önce)', m.sourceLabel], ['Hedef (sonra)', m.targetLabel], ['Gizlilik sınıfı', m.classificationLabel], ['Yöntem', m.modeLabel],
        ['Oluşturan', m.createdBy], ['Oluşturulma', formatDateTime(m.createdAt)], ['Tamamlanma', formatDateTime(m.finishedAt)],
        ['Raporu alan', m.generatedBy], ['Rapor tarihi', formatDateTime(m.generatedAt)],
    ]);
    if (m.purgedNote) { doc.moveDown(0.3); box(m.purgedNote, '#FEF9C3', '#FACC15'); }
    heading('Özet');
    kv(m.summaryRows);
    heading('Sinyaller');
    if (m.signalRows.length) kv(m.signalRows); else text('Sinyal tespit edilmedi.', { color: '#6B7280' });
    heading('Yapay zekâ analizi');
    box(m.ai.note, m.ai.performed ? '#EEF2FF' : '#FEF9C3', m.ai.performed ? '#C7D2FE' : '#FACC15');
    if (m.ai.performed) {
        kv([
            ['Model', m.ai.model ?? '—'], ['Uç nokta', m.ai.endpoint ?? '—'],
            ['Gönderilen / gönderilmeyen değişiklik', `${m.ai.sentChanges} / ${m.ai.skippedChanges}`],
            ['Maskelenen kişisel veri', m.ai.masked ?? 'yok'], ['Reddedilen model çıktısı', String(m.ai.rejected)], ['Tamamlanma', formatDateTime(m.ai.finishedAt)],
        ]);
        if (m.ai.summary) box(`AI özeti (öneri): ${m.ai.summary}`, '#EEF2FF', '#C7D2FE');
    }
    heading(`Değişiklikler (${m.totalChanges})`);
    if (m.omittedChanges) box(`Rapor sınırı nedeniyle son ${m.omittedChanges} değişiklik rapora alınmadı; tamamı uygulamada görülebilir.`, '#FEF9C3', '#FACC15');
    if (m.truncatedTexts) box(`${m.truncatedTexts} metin rapor sınırı nedeniyle kısaltıldı.`, '#FEF9C3', '#FACC15');
    if (!m.changes.length) text('Değişiklik yok: iki taraf içerik olarak aynı.', { color: '#6B7280' });
    for (const ch of m.changes) change(ch);
    doc.moveDown(0.5);
    text(m.disclaimer, { size: 8, color: '#6B7280' });

    // --- her sayfaya gizlilik işareti + sayfa numarası (kenar boşluğuna; otomatik sayfa eklemesin) ---
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const { bottom } = doc.page.margins;
        doc.page.margins.bottom = 0;
        doc.font('B').fontSize(8.5).fillColor('#B91C1C').text(m.marking, MARGIN, 24, { width: W, align: 'center', lineBreak: false });
        doc.font('R').fontSize(8).fillColor('#6B7280')
            .text(`${m.marking}  ·  ${m.code}  ·  Sayfa ${i - range.start + 1} / ${range.count}`, MARGIN, doc.page.height - 34, { width: W, align: 'center', lineBreak: false });
        doc.page.margins.bottom = bottom;
    }
    doc.end();
    return done;
}
