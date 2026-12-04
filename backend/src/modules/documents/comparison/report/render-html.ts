import { formatDateTime, type ComparisonReportModel, type ReportChange } from './report-model';

/** Tüm dinamik değerler kaçırılır; betik ve dış kaynak yok (indirilen dosya tek başına açılır). */
export function escapeHtml(v: string | number | null | undefined): string {
    return String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const e = escapeHtml;
const KIND_CLASS: Record<string, string> = { ADDED: 'k-add', REMOVED: 'k-del', MODIFIED: 'k-mod', MOVED: 'k-mov' };

const CSS = `
*{box-sizing:border-box}body{font-family:"Noto Sans","Segoe UI",Arial,sans-serif;color:#1f2937;margin:0;padding:24px;font-size:13px;line-height:1.5}
.mark{background:#7f1d1d;color:#fff;text-align:center;font-weight:700;letter-spacing:.06em;padding:6px;font-size:12px}
.mark.c-PUBLIC{background:#166534}.mark.c-INTERNAL{background:#1e3a8a}.mark.c-CONFIDENTIAL{background:#9a3412}.mark.c-SECRET{background:#7f1d1d}
h1{font-size:20px;margin:16px 0 4px}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #d1d5db;padding-bottom:4px}
table{border-collapse:collapse;width:100%;margin:6px 0}th,td{border:1px solid #d1d5db;padding:5px 7px;text-align:left;vertical-align:top}
th{background:#f3f4f6;font-weight:600;width:32%}.meta td,.meta th{font-size:12px}
.note{background:#fef9c3;border:1px solid #facc15;padding:8px 10px;margin:8px 0;border-radius:4px}
.ai{background:#eef2ff;border:1px solid #c7d2fe;padding:8px 10px;margin:6px 0;border-radius:4px}
.ch{border:1px solid #d1d5db;border-radius:6px;margin:10px 0;page-break-inside:avoid}
.ch-h{padding:6px 10px;background:#f9fafb;border-bottom:1px solid #e5e7eb;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ch-b{padding:8px 10px}.badge{display:inline-block;border-radius:10px;padding:1px 8px;font-size:11px;font-weight:600;background:#e5e7eb}
.k-add{background:#dcfce7;color:#166534}.k-del{background:#fee2e2;color:#991b1b}.k-mod{background:#fef3c7;color:#92400e}.k-mov{background:#dbeafe;color:#1e40af}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:8px}.txt{white-space:pre-wrap;word-break:break-word;background:#fafafa;border:1px solid #eee;padding:6px;border-radius:4px;min-height:24px}
.lbl{font-size:11px;color:#6b7280;font-weight:600;margin-bottom:2px}.muted{color:#6b7280}.small{font-size:11px}
footer{margin-top:24px;font-size:11px;color:#6b7280}
@media print{body{padding:0}.ch{break-inside:avoid}}
`;

function kv(rows: [string, string][]): string {
    return `<table class="meta"><tbody>${rows.map(([k, v]) => `<tr><th>${e(k)}</th><td>${e(v)}</td></tr>`).join('')}</tbody></table>`;
}

function changeBlock(ch: ReportChange): string {
    const parts: string[] = [];
    parts.push(`<div class="ch"><div class="ch-h"><strong>#${ch.no}</strong><span class="badge ${KIND_CLASS[ch.kind] ?? ''}">${e(ch.kindLabel)}</span>`
        + `<span>${e(ch.location)}</span><span class="muted small">Benzerlik: ${e(ch.similarity)}</span>`
        + ch.signals.map(s => `<span class="badge">${e(s)}</span>`).join('')
        + `</div><div class="ch-b">`);
    parts.push(`<div class="cols"><div><div class="lbl">Önce (kaynak)</div><div class="txt">${ch.before == null ? '<span class="muted">—</span>' : e(ch.before)}</div></div>`
        + `<div><div class="lbl">Sonra (hedef)</div><div class="txt">${ch.after == null ? '<span class="muted">—</span>' : e(ch.after)}</div></div></div>`);
    if (ch.signalDetails.length) parts.push(`<div class="small" style="margin-top:6px"><span class="lbl">Sinyal ayrıntısı:</span> ${ch.signalDetails.map(e).join(' · ')}</div>`);
    parts.push(`<div class="small" style="margin-top:6px"><span class="lbl">Değerlendirme:</span> ${e(ch.review)}${ch.reviewedBy ? ` <span class="muted">(${e(ch.reviewedBy)})</span>` : ''}${ch.reviewNote ? ` — ${e(ch.reviewNote)}` : ''}</div>`);
    if (ch.ai) {
        parts.push(`<div class="ai small"><div><strong>AI önerisi</strong> · ${e(ch.ai.severity)} · ${e(ch.ai.category)}</div><div>${e(ch.ai.explanation)}</div>`
            + (ch.ai.quote ? `<div class="muted">Dayanak: “${e(ch.ai.quote)}” — ${e(ch.ai.quoteStatus)}</div>` : '') + `</div>`);
    }
    parts.push('</div></div>');
    return parts.join('');
}

export function renderHtml(m: ComparisonReportModel): Buffer {
    const mark = `<div class="mark c-${e(m.classification)}">${e(m.marking)}</div>`;
    const ai = m.ai;
    const aiRows: [string, string][] = ai.performed ? [
        ['Model', ai.model ?? '—'],
        ['Uç nokta', ai.endpoint ?? '—'],
        ['Gönderilen / gönderilmeyen değişiklik', `${ai.sentChanges} / ${ai.skippedChanges}`],
        ['Maskelenen kişisel veri', ai.masked ?? 'yok'],
        ['Reddedilen model çıktısı', String(ai.rejected)],
        ['Tamamlanma', formatDateTime(ai.finishedAt)],
    ] : [];
    const html = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${e(m.code)} — ${e(m.title)}</title><style>${CSS}</style></head><body>
${mark}
<h1>${e(m.title)}</h1><div class="muted">${e(m.code)}</div>
<h2>Karşılaştırma bilgileri</h2>
${kv([
        ['Kaynak (önce)', m.sourceLabel], ['Hedef (sonra)', m.targetLabel], ['Gizlilik sınıfı', m.classificationLabel], ['Yöntem', m.modeLabel],
        ['Oluşturan', m.createdBy], ['Oluşturulma', formatDateTime(m.createdAt)], ['Tamamlanma', formatDateTime(m.finishedAt)],
        ['Raporu alan', m.generatedBy], ['Rapor tarihi', formatDateTime(m.generatedAt)],
    ])}
${m.purgedNote ? `<div class="note">${e(m.purgedNote)}</div>` : ''}
<h2>Özet</h2>${kv(m.summaryRows)}
<h2>Sinyaller</h2>${m.signalRows.length ? kv(m.signalRows) : '<p class="muted">Sinyal tespit edilmedi.</p>'}
<h2>Yapay zekâ analizi</h2>
<div class="${ai.performed ? 'ai' : 'note'}">${e(ai.note)}</div>
${ai.performed ? kv(aiRows) + (ai.summary ? `<div class="ai"><div class="lbl">AI özeti (öneri)</div>${e(ai.summary)}</div>` : '') : ''}
<h2>Değişiklikler (${m.totalChanges})</h2>
${m.omittedChanges ? `<div class="note">Rapor sınırı nedeniyle son ${m.omittedChanges} değişiklik rapora alınmadı; tamamı uygulamada görülebilir.</div>` : ''}
${m.truncatedTexts ? `<div class="note">${m.truncatedTexts} metin rapor sınırı nedeniyle kısaltıldı.</div>` : ''}
${m.changes.length ? m.changes.map(changeBlock).join('\n') : '<p class="muted">Değişiklik yok: iki taraf içerik olarak aynı.</p>'}
<footer>${e(m.disclaimer)}</footer>
${mark}
</body></html>`;
    return Buffer.from(html, 'utf8');
}
