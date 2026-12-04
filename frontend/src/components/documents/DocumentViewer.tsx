'use client';

import { useEffect, useState } from 'react';
import { Button, LoadingState } from '@/components/ui';
import { documentsApi, type DocPreview, type DocPreviewResponse, type PreviewBlock, type PreviewPara, type PreviewRun, type PreviewSheet } from '@/lib/documents-api';

/**
 * Doküman görüntüleyici. İçerik backend'den yapısal JSON gelir ve yalnız React öğeleriyle çizilir
 * (dangerouslySetInnerHTML yok — dokümandaki metin hiçbir zaman HTML olarak yorumlanmaz).
 * PDF tarayıcının kendi görüntüleyicisinde, kimlikli istekle alınan blob üzerinden açılır.
 */
export function DocumentViewer({ docId, versionId, onDownload, onTextView }: {
    docId: string; versionId: string; onDownload?: () => void; onTextView?: () => void;
}) {
    const [data, setData] = useState<DocPreviewResponse | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        // Sürüm değişince bileşen `key` ile yeniden kurulur; durum sıfırlaması gerekmez.
        let alive = true;
        documentsApi.preview(docId, versionId)
            .then(r => { if (alive) setData(r); })
            .catch(e => { if (alive) setErr(e instanceof Error ? e.message : 'Doküman görüntülenemedi'); })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [docId, versionId]);

    if (loading) return <LoadingState compact message="Doküman hazırlanıyor…" />;
    if (err || !data) {
        return (
            <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                {err ?? 'Doküman görüntülenemedi'}
                {onTextView && <Button size="sm" variant="ghost" className="ml-2" onClick={onTextView}>Metin görünümüne geç</Button>}
            </div>
        );
    }
    return <PreviewBody data={data} docId={docId} onDownload={onDownload} onTextView={onTextView} />;
}

function PreviewBody({ data, docId, onDownload, onTextView }: { data: DocPreviewResponse; docId: string; onDownload?: () => void; onTextView?: () => void }) {
    const p = data.preview;
    switch (p.kind) {
        case 'pdf': return <PdfFrame docId={docId} data={data} onTextView={onTextView} />;
        case 'docx': return <><FidelityNote onDownload={onDownload} text="Word belgesi biçimiyle (başlık, liste, tablo, kalın/italik) gösteriliyor; görseller, şekiller, metin kutuları ve üst/alt bilgi bu görünümde yer almaz." /><Sheet><DocxBlocks blocks={p.blocks} /></Sheet>{p.truncated && <Truncated />}</>;
        case 'sheet': return <SheetView preview={p} onDownload={onDownload} />;
        case 'slides': return <><FidelityNote onDownload={onDownload} text="Sunumun slayt metinleri gösteriliyor; görseller ve yerleşim bu görünümde yer almaz." /><SlidesView slides={p.slides} /></>;
        case 'text': return <><Sheet><TextBlocks preview={p} /></Sheet>{p.truncated && <Truncated />}</>;
    }
}

function FidelityNote({ text, onDownload }: { text: string; onDownload?: () => void }) {
    return (
        <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{text}</span>
            {onDownload && <button type="button" onClick={onDownload} className="font-medium text-blue-600 hover:underline">Aslını indir</button>}
        </p>
    );
}

function Truncated() {
    return <p className="mt-2 text-xs text-amber-700">Doküman çok uzun olduğu için görünüm kısaltıldı; tamamı için dosyayı indirin.</p>;
}

/** A4 benzeri beyaz sayfa. */
function Sheet({ children }: { children: React.ReactNode }) {
    return (
        <div className="max-h-[75vh] overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-4 sm:p-6">
            <article className="mx-auto max-w-[820px] rounded bg-white px-8 py-10 text-[15px] leading-relaxed text-slate-900 shadow-sm sm:px-14">{children}</article>
        </div>
    );
}

// ---------- PDF ----------

function PdfFrame({ docId, data, onTextView }: { docId: string; data: DocPreviewResponse; onTextView?: () => void }) {
    const [url, setUrl] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => {
        if (!data.canOpenOriginal) return;
        let created: string | null = null;
        let alive = true;
        documentsApi.previewPdf(docId, data.versionId)
            .then(b => { created = URL.createObjectURL(b); if (alive) setUrl(created); else URL.revokeObjectURL(created); })
            .catch(e => { if (alive) setErr(e instanceof Error ? e.message : 'PDF açılamadı'); });
        return () => { alive = false; if (created) URL.revokeObjectURL(created); };
    }, [docId, data.versionId, data.canOpenOriginal]);

    if (!data.canOpenOriginal) {
        return (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                PDF dosyasının aslını uygulama içinde açmak için <strong>indirme yetkisi</strong> (document:download) gerekir.
                {onTextView && <> Dokümanın metnini <button type="button" className="font-medium text-blue-600 hover:underline" onClick={onTextView}>metin görünümünde</button> okuyabilirsiniz.</>}
            </div>
        );
    }
    if (err) return <p role="alert" className="text-sm text-red-600">{err}</p>;
    if (!url) return <LoadingState compact message="PDF yükleniyor…" />;
    return (
        <div>
            <p className="mb-2 text-xs text-slate-500">PDF tarayıcının görüntüleyicisinde açıldı{data.preview.kind === 'pdf' && data.preview.pageCount ? ` · ${data.preview.pageCount} sayfa` : ''}. Görüntüleme denetim kaydına yazılır.</p>
            <iframe title={`${data.fileName} (v${data.versionNo})`} src={url} className="h-[78vh] w-full rounded-xl border border-slate-200 bg-white" />
        </div>
    );
}

// ---------- Word ----------

function Runs({ runs }: { runs: PreviewRun[] }) {
    return <>{runs.map((r, i) => {
        let el: React.ReactNode = r.t;
        if (r.b) el = <strong>{el}</strong>;
        if (r.i) el = <em>{el}</em>;
        if (r.u) el = <u>{el}</u>;
        if (r.s) el = <s>{el}</s>;
        return <span key={i} className="whitespace-pre-wrap">{el}</span>;
    })}</>;
}

const ALIGN: Record<string, string> = { center: 'text-center', right: 'text-right', justify: 'text-justify' };
const H_CLASS = ['', 'text-2xl font-bold mt-6 mb-3', 'text-xl font-bold mt-5 mb-2', 'text-lg font-semibold mt-4 mb-2', 'text-base font-semibold mt-3 mb-1', 'text-base font-semibold mt-3 mb-1', 'text-sm font-semibold mt-2 mb-1'];

function Para({ p, compact }: { p: PreviewPara; compact?: boolean }) {
    const align = p.align ? ALIGN[p.align] : '';
    if (!p.runs.length) return <div className={compact ? 'h-2' : 'h-4'} aria-hidden />;
    if (p.heading) {
        const Tag = `h${Math.min(p.heading + 1, 6)}` as 'h2';
        return <Tag className={`${H_CLASS[p.heading]} ${align} text-slate-900`}><Runs runs={p.runs} /></Tag>;
    }
    return <p className={`${compact ? 'my-0.5' : 'my-2'} ${align}`}><Runs runs={p.runs} /></p>;
}

/** Ardışık liste paragraflarını düzeyine göre girintili <ol>/<ul> olarak gruplar. */
function DocxBlocks({ blocks }: { blocks: PreviewBlock[] }) {
    const out: React.ReactNode[] = [];
    for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (b.type === 'table') { out.push(<DocxTable key={i} rows={b.rows} />); continue; }
        if (!b.list) { out.push(<Para key={i} p={b} />); continue; }
        const items: PreviewPara[] = [];
        let j = i;
        while (j < blocks.length && blocks[j].type === 'p' && (blocks[j] as PreviewPara).list) items.push(blocks[j++] as PreviewPara);
        out.push(<ListGroup key={i} items={items} />);
        i = j - 1;
    }
    return <>{out}</>;
}

function ListGroup({ items }: { items: PreviewPara[] }) {
    // Düz liste + düzey girintisi; sıralı düzeyler kendi sayacını tutar (Word numaralandırmasına yakın).
    const counters: number[] = [];
    return (
        <div className="my-2 space-y-1">
            {items.map((p, k) => {
                const lv = p.list!.level;
                counters.length = lv + 1;
                counters[lv] = (counters[lv] ?? 0) + 1;
                const marker = p.list!.ordered ? `${counters[lv]}.` : ['•', '◦', '▪'][lv % 3];
                return (
                    <div key={k} className={`flex gap-2 ${p.align ? ALIGN[p.align] : ''}`} style={{ paddingLeft: `${lv * 1.5}rem` }}>
                        <span className="w-6 shrink-0 text-right text-slate-500">{marker}</span>
                        <span className="min-w-0 flex-1"><Runs runs={p.runs} /></span>
                    </div>
                );
            })}
        </div>
    );
}

function DocxTable({ rows }: { rows: { paras: PreviewPara[]; colSpan?: number }[][] }) {
    return (
        <div className="my-4 overflow-x-auto">
            <table className="w-full border-collapse text-sm">
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={i}>
                            {r.map((c, k) => (
                                <td key={k} colSpan={c.colSpan} className="border border-slate-300 px-2 py-1.5 align-top">
                                    {c.paras.map((p, n) => <Para key={n} p={p} compact />)}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

// ---------- Excel / CSV ----------

const colName = (n: number) => { let s = ''; for (let x = n + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s; return s; };

function SheetView({ preview, onDownload }: { preview: Extract<DocPreview, { kind: 'sheet' }>; onDownload?: () => void }) {
    const [idx, setIdx] = useState(0);
    const s: PreviewSheet | undefined = preview.sheets[idx];
    if (!s) return <p className="text-sm text-slate-600">Dosyada gösterilecek sayfa yok.</p>;
    const cols = s.rows.reduce((m, r) => Math.max(m, r.length), 0);
    return (
        <div>
            <FidelityNote onDownload={onDownload} text="Hücre değerleri gösteriliyor (formüller sonuç değeriyle); biçim, birleştirilmiş hücreler ve grafikler bu görünümde yer almaz." />
            {preview.sheets.length > 1 && (
                <div role="tablist" className="mb-2 flex flex-wrap gap-1">
                    {preview.sheets.map((x, i) => (
                        <button key={i} role="tab" aria-selected={i === idx} type="button" onClick={() => setIdx(i)}
                            className={`rounded-md border px-2.5 py-1 text-xs ${i === idx ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                            {x.name}{x.hidden ? ' (gizli)' : ''}
                        </button>
                    ))}
                </div>
            )}
            {!s.rows.length ? <p className="text-sm text-slate-600">Bu sayfa boş.</p> : (
                <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200 bg-white">
                    <table className="min-w-full border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-100 text-slate-500">
                            <tr><th className="border border-slate-200 px-2 py-1" />{Array.from({ length: cols }, (_, i) => <th key={i} className="border border-slate-200 px-2 py-1 font-medium">{colName(i)}</th>)}</tr>
                        </thead>
                        <tbody>
                            {s.rows.map((r, i) => (
                                <tr key={i}>
                                    <th className="border border-slate-200 bg-slate-50 px-2 py-1 text-right font-normal text-slate-400">{s.rowNumbers[i]}</th>
                                    {Array.from({ length: cols }, (_, k) => <td key={k} className="max-w-[320px] whitespace-pre-wrap border border-slate-200 px-2 py-1 align-top text-slate-800">{r[k] ?? ''}</td>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {(s.truncatedRows || s.truncatedCols || preview.truncated) && (
                <p className="mt-2 text-xs text-amber-700">
                    Görünüm kısaltıldı{s.truncatedRows ? ' (ilk 500 dolu satır)' : ''}{s.truncatedCols ? ' (ilk 50 sütun)' : ''}{preview.truncated ? ' (ilk 20 sayfa)' : ''}; tamamı için dosyayı indirin.
                </p>
            )}
        </div>
    );
}

// ---------- PowerPoint ----------

function SlidesView({ slides }: { slides: { no: number; title: string | null; lines: string[] }[] }) {
    if (!slides.length) return <p className="text-sm text-slate-600">Sunumda metin bulunamadı.</p>;
    return (
        <div className="max-h-[75vh] space-y-3 overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-4">
            {slides.map(s => (
                <section key={s.no} className="mx-auto aspect-[16/9] max-w-[820px] overflow-auto rounded bg-white p-6 shadow-sm">
                    <div className="mb-2 text-[11px] font-medium text-slate-400">Slayt {s.no}</div>
                    {s.title && <h3 className="mb-3 text-xl font-bold text-slate-900">{s.title}</h3>}
                    <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">{s.lines.map((l, i) => <li key={i} className="whitespace-pre-wrap">{l}</li>)}</ul>
                </section>
            ))}
        </div>
    );
}

// ---------- Metin / Markdown ----------

function TextBlocks({ preview }: { preview: Extract<DocPreview, { kind: 'text' }> }) {
    if (preview.format === 'txt') {
        return <pre className="whitespace-pre-wrap break-words font-mono text-[13px] text-slate-800">{preview.blocks.map(b => b.text).join('\n')}</pre>;
    }
    return <>{preview.blocks.map((b, i) => b.heading
        ? <Para key={i} p={{ type: 'p', heading: b.heading, runs: [{ t: b.text }] }} />
        : b.list ? <div key={i} className="flex gap-2"><span className="w-6 shrink-0 text-right text-slate-500">•</span><span className="whitespace-pre-wrap">{b.text}</span></div>
            : b.text ? <p key={i} className="my-2 whitespace-pre-wrap">{b.text}</p> : <div key={i} className="h-3" aria-hidden />)}</>;
}
