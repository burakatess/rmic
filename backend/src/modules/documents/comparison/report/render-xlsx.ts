import ExcelJS from 'exceljs';
import { formatDateTime, sanitizeCell, type ComparisonReportModel } from './report-model';

/** Hücreye yazılan her metin formül enjeksiyonuna karşı temizlenir (CSV'ye dönüştürülse de çalışmasın). */
const t = (v: string | null | undefined) => sanitizeCell(v ?? '');
const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
const MARK_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7F1D1D' } };

function markRow(ws: ExcelJS.Worksheet, m: ComparisonReportModel, span: number) {
    const r = ws.addRow([t(m.marking)]);
    ws.mergeCells(r.number, 1, r.number, span);
    r.getCell(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    r.getCell(1).fill = MARK_FILL;
    r.getCell(1).alignment = { horizontal: 'center' };
}

function setHeaderFooter(ws: ExcelJS.Worksheet, m: ComparisonReportModel) {
    // Yazdırmada her sayfada gizlilik işareti. & karakteri başlık kodudur; kaçırılır.
    const mark = m.marking.replace(/&/g, '&&');
    ws.headerFooter.oddHeader = `&C&B${mark}`;
    ws.headerFooter.oddFooter = `&L${m.code.replace(/&/g, '&&')}&C${mark}&RSayfa &P / &N`;
}

export async function renderXlsx(m: ComparisonReportModel): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'RMIC GRC';
    wb.created = m.generatedAt;
    wb.title = `${m.code} ${m.title}`;
    wb.subject = m.marking;

    // --- Özet sayfası ---
    const s = wb.addWorksheet('Özet');
    s.columns = [{ width: 38 }, { width: 80 }];
    setHeaderFooter(s, m);
    markRow(s, m, 2);
    const title = s.addRow([t(m.title), t(m.code)]);
    title.font = { bold: true, size: 13 };
    const section = (name: string) => { const r = s.addRow([t(name)]); r.font = { bold: true }; r.getCell(1).fill = HEADER_FILL; s.mergeCells(r.number, 1, r.number, 2); };
    const kv = (k: string, v: string) => { const r = s.addRow([t(k), t(v)]); r.getCell(2).alignment = { wrapText: true, vertical: 'top' }; };
    section('Karşılaştırma bilgileri');
    kv('Kaynak (önce)', m.sourceLabel); kv('Hedef (sonra)', m.targetLabel); kv('Gizlilik sınıfı', m.classificationLabel); kv('Yöntem', m.modeLabel);
    kv('Oluşturan', m.createdBy); kv('Oluşturulma', formatDateTime(m.createdAt)); kv('Tamamlanma', formatDateTime(m.finishedAt));
    kv('Raporu alan', m.generatedBy); kv('Rapor tarihi', formatDateTime(m.generatedAt));
    if (m.purgedNote) kv('Not', m.purgedNote);
    section('Özet');
    m.summaryRows.forEach(([k, v]) => kv(k, v));
    section('Sinyaller');
    if (m.signalRows.length) m.signalRows.forEach(([k, v]) => kv(k, v)); else kv('Sinyal', 'Tespit edilmedi');
    section('Yapay zekâ analizi');
    kv('Durum', m.ai.note);
    if (m.ai.performed) {
        kv('Model', m.ai.model ?? '—'); kv('Uç nokta', m.ai.endpoint ?? '—');
        kv('Gönderilen / gönderilmeyen değişiklik', `${m.ai.sentChanges} / ${m.ai.skippedChanges}`);
        kv('Maskelenen kişisel veri', m.ai.masked ?? 'yok'); kv('Reddedilen model çıktısı', String(m.ai.rejected));
        if (m.ai.summary) kv('AI özeti (öneri)', m.ai.summary);
    }
    if (m.omittedChanges) kv('Sınır', `Rapor sınırı nedeniyle ${m.omittedChanges} değişiklik rapora alınmadı.`);
    if (m.truncatedTexts) kv('Sınır', `${m.truncatedTexts} metin rapor sınırı nedeniyle kısaltıldı.`);
    kv('Açıklama', m.disclaimer);
    markRow(s, m, 2);

    // --- Değişiklikler sayfası ---
    const c = wb.addWorksheet('Değişiklikler', { views: [{ state: 'frozen', ySplit: 2 }] });
    setHeaderFooter(c, m);
    const headers = ['Sıra', 'Tür', 'Konum', 'Önce (kaynak)', 'Sonra (hedef)', 'Benzerlik', 'Sinyaller', 'Sinyal ayrıntısı', 'Değerlendirme', 'Değerlendiren', 'Değerlendirme notu',
        'AI önem (öneri)', 'AI kategori', 'AI açıklaması', 'AI dayanak alıntısı', 'Alıntı doğrulaması'];
    c.columns = [8, 14, 30, 60, 60, 11, 26, 34, 18, 26, 30, 16, 16, 50, 36, 26].map(width => ({ width }));
    markRow(c, m, headers.length);
    const h = c.addRow(headers);
    h.font = { bold: true };
    h.eachCell(cell => { cell.fill = HEADER_FILL; cell.alignment = { wrapText: true, vertical: 'top' }; });
    for (const ch of m.changes) {
        const r = c.addRow([
            ch.no, t(ch.kindLabel), t(ch.location), t(ch.before), t(ch.after), t(ch.similarity), t(ch.signals.join(', ')), t(ch.signalDetails.join('\n')),
            t(ch.review), t(ch.reviewedBy), t(ch.reviewNote),
            t(ch.ai?.severity), t(ch.ai?.category), t(ch.ai?.explanation), t(ch.ai?.quote), t(ch.ai?.quoteStatus),
        ]);
        r.eachCell(cell => { cell.alignment = { wrapText: true, vertical: 'top' }; });
    }
    if (!m.changes.length) c.addRow(['', t('Değişiklik yok: iki taraf içerik olarak aynı.')]);
    c.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: headers.length } };

    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
}
