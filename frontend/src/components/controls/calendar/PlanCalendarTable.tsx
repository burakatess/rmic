'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlanRow, StaffRow } from '@/types/planning';
import { MONTHS, MSHORT, n1 } from '@/components/controls/planning/planning-format';
import {
    allowedTargets, generationStatus, isMovable, LOCKED_TEST_STATUSES, missingFields, movedMonths, PLANNING_STATUS_LABEL, planningStatus, testForMonth, testMonths,
    type Changes, type PlanningStatus,
} from './calendar-model';

type ColKey = 'select' | 'code' | 'name' | 'description' | 'directorate' | 'unit' | 'frequency' | 'first' | 'second' | 'duration'
    | `m${number}` | 'annual' | 'planning' | 'generation' | 'actions';
interface ColDef { key: ColKey; label: string; width: number; sticky?: boolean; align?: 'left' | 'center' | 'right'; resizable?: boolean }

const COLUMNS: ColDef[] = [
    { key: 'select', label: '', width: 36, sticky: true, align: 'center' },
    { key: 'code', label: 'Kontrol Kodu', width: 128, sticky: true, resizable: true },
    { key: 'name', label: 'Kontrol Adı', width: 220, sticky: true, resizable: true },
    { key: 'description', label: 'Kontrol Tanımı', width: 220, resizable: true },
    { key: 'directorate', label: 'İlgili Direktörlük', width: 150, resizable: true },
    { key: 'unit', label: 'İlgili Birim', width: 130, resizable: true },
    { key: 'frequency', label: 'Kontrol Periyodu', width: 96, resizable: true },
    { key: 'first', label: 'Birinci Kontrolcü', width: 160, resizable: true },
    { key: 'second', label: 'İkinci Kontrolcü', width: 160, resizable: true },
    { key: 'duration', label: 'Tahmini Süre (s)', width: 84, align: 'right', resizable: true },
    ...MONTHS.map((label, index) => ({ key: `m${index + 1}` as ColKey, label, width: 58, align: 'center' as const })),
    { key: 'annual', label: 'Yıllık Test Sayısı', width: 76, align: 'center', resizable: true },
    { key: 'planning', label: 'Planlama Durumu', width: 130, resizable: true },
    { key: 'generation', label: 'Test Üretim Durumu', width: 130, resizable: true },
    { key: 'actions', label: 'İşlemler', width: 120 },
];

const PLANNING_TONE: Record<PlanningStatus, string> = {
    NOT_PLANNED: 'bg-slate-100 text-slate-600', REMOVING: 'bg-rose-50 text-rose-700', INCOMPLETE: 'bg-amber-50 text-amber-800',
    UNSAVED: 'bg-violet-50 text-violet-700', PENDING: 'bg-blue-50 text-blue-700', PLANNED: 'bg-emerald-50 text-emerald-700',
};
const TEST_STATUS_LABEL: Record<string, string> = {
    BEKLIYOR: 'Bekliyor', DEVAM_EDIYOR: 'Devam ediyor', ONAY_BEKLIYOR: 'Onay bekliyor', GERI_GONDERILDI: 'Geri gönderildi', TAMAMLANDI: 'Tamamlandı', ONAYLANDI: 'Onaylandı',
};

function lastBusinessDay(year: number, month: number) {
    const day = new Date(year, month, 0);
    while (day.getDay() === 0 || day.getDay() === 6) day.setDate(day.getDate() - 1);
    return day.toLocaleDateString('tr-TR');
}

export interface PlanCalendarTableProps {
    year: number;
    rows: PlanRow[];
    changes: Changes;
    editable: boolean;
    selected: Set<string>;
    onSelect: (next: Set<string>) => void;
    onMove: (row: PlanRow, from: number, to: number) => void;
    onAssign: (row: PlanRow, field: 'assigneeId' | 'secondControllerId', userId: string | null) => void;
    onMonthAssignments: (row: PlanRow) => void;
    onRetrospective: (row: PlanRow) => void;
    onEditSettings: (row: PlanRow) => void;
    staff: StaffRow[];
    names: { dir: (id: string | null) => string; unit: (id: string | null) => string; staffName: (id: string | null) => string };
    overMonths: number[];
    storageKey: string;
}

export function PlanCalendarTable(props: PlanCalendarTableProps) {
    const { year, rows, changes, editable, selected, onSelect, onMove, onAssign, staff, names, overMonths, storageKey } = props;
    const [widths, setWidths] = useState<Record<string, number>>({});
    const [drag, setDrag] = useState<{ controlId: string; from: number; targets: number[] } | null>(null);
    const [hover, setHover] = useState<number | null>(null);
    const resize = useRef<{ key: string; startX: number; startWidth: number } | null>(null);

    useEffect(() => {
        try { setWidths(JSON.parse(localStorage.getItem(`calendar-widths-${storageKey}`) ?? '{}') || {}); } catch { setWidths({}); }
    }, [storageKey]);
    useEffect(() => {
        const move = (event: MouseEvent) => {
            if (!resize.current) return;
            const { key, startX, startWidth } = resize.current;
            setWidths(current => ({ ...current, [key]: Math.max(60, startWidth + event.clientX - startX) }));
        };
        const up = () => {
            if (!resize.current) return;
            resize.current = null;
            setWidths(current => { try { localStorage.setItem(`calendar-widths-${storageKey}`, JSON.stringify(current)); } catch { /* oturum içi */ } return current; });
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    }, [storageKey]);

    const width = (col: ColDef) => widths[col.key] ?? col.width;
    const stickyLeft = useMemo(() => {
        const out: Record<string, number> = {};
        let left = 0;
        for (const col of COLUMNS) if (col.sticky) { out[col.key] = left; left += widths[col.key] ?? col.width; }
        return out;
    }, [widths]);
    // Spec 6.5: seçim yalnız seçili yılın Ekip ve Kapasite Planındaki aktif kişilerden.
    const activeStaff = staff.filter(person => person.isActive && person.teamMember);
    // Düzenlenebilir taslakta plan dışı kontroller de seçilir (toplu "Plana al" bunlar içindir);
    // onaylı planda seçim yalnız test üretimi içindir, o yüzden yalnız plandaki kontroller.
    const canSelect = (row: PlanRow) => editable || row.inScope;
    const selectable = rows.filter(canSelect).map(row => row.controlId);
    const allSelected = selectable.length > 0 && selectable.every(id => selected.has(id));

    const cellStyle = (col: ColDef): React.CSSProperties => ({
        width: width(col), minWidth: width(col), maxWidth: width(col),
        ...(col.sticky ? { position: 'sticky', left: stickyLeft[col.key], zIndex: 2 } : {}),
    });

    const controllerSelect = (row: PlanRow, field: 'assigneeId' | 'secondControllerId') => {
        const value = row[field] ?? '';
        const other = field === 'assigneeId' ? row.secondControllerId : row.assigneeId;
        const required = field === 'assigneeId' || row.secondRequired || row.frequency !== 'AD_HOC';
        if (!editable || !row.inScope) return <span className="truncate">{value ? names.staffName(value) : '—'}</span>;
        const known = !value || activeStaff.some(person => person.userId === value);
        return (
            <select aria-label={`${row.code} ${field === 'assigneeId' ? 'birinci' : 'ikinci'} kontrolcü`} value={value}
                onChange={event => onAssign(row, field, event.target.value || null)}
                className={`w-full rounded border bg-white px-1 py-0.5 text-xs ${!value && required ? 'border-amber-400' : 'border-slate-200'}`}>
                <option value="">{activeStaff.length ? 'Seçin' : 'Ekip tanımlı değil'}</option>
                {!known && <option value={value}>{names.staffName(value)}</option>}
                {activeStaff.map(person => <option key={person.userId} value={person.userId} disabled={person.userId === other}>{person.name}</option>)}
            </select>
        );
    };

    const monthCell = (row: PlanRow, month: number) => {
        const months = testMonths(row, changes[row.controlId]);
        const isTarget = drag?.controlId === row.controlId && drag.targets.includes(month);
        const dragRow = drag?.controlId === row.controlId;
        // Bırakılınca oluşacak dizilim (dönemsel kontrolde tüm kutucuklar birlikte) önizlenir.
        const landing = dragRow && drag && hover !== null ? movedMonths(row.frequency, months, drag.from, hover) : [];
        const planned = row.inScope && months.includes(month);
        const test = planned ? testForMonth(row, changes[row.controlId], month) : row.tests?.byMonth[month];
        const fromMonth = test && 'fromMonth' in test ? test.fromMonth as number : month;
        const moving = !!test && fromMonth !== month;
        const locked = !!test && LOCKED_TEST_STATUSES.has(test.status);
        // Dönemsel kontrolün kutucukları birlikte taşındığından, çalışması başlamış tek bir test bile tüm satırı kilitler.
        const rowLocked = Object.values(row.tests?.byMonth ?? {}).some(t => LOCKED_TEST_STATUSES.has(t.status));
        const movable = editable && row.inScope && isMovable(row.frequency) && !locked && (row.frequency === 'AD_HOC' || !rowLocked);
        const executions = row.counts[month - 1];
        const tone = locked ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
            : moving ? 'bg-violet-600 text-white border-violet-600'
            : test ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-blue-700 border-blue-400 border-dashed';
        const title = [
            `${MONTHS[month - 1]} ${year}`,
            test ? `${test.testNo} · ${TEST_STATUS_LABEL[test.status] ?? test.status}` : 'Test henüz üretilmedi',
            moving ? `${MONTHS[fromMonth - 1]} ayından taşınacak (kaydet → onay → testleri üret); test kodu korunur` : null,
            executions > 1 ? `${executions} kontrol uygulaması (gerçek sıklık)` : null,
            `${n1(row.monthlyWL[month - 1])} saat`,
            locked ? 'Çalışma başladığı için taşınamaz'
                : rowLocked && !movable && isMovable(row.frequency) ? 'Bu kontrolün başlamış bir testi var; dönem kutucukları birlikte taşınamaz'
                : movable ? (row.frequency === 'AD_HOC' || row.frequency === 'ANNUAL' ? 'Sürükleyerek başka aya taşıyın' : 'Sürükleyin: dönemin tüm kutucukları aralık korunarak birlikte taşınır') : null,
        ].filter(Boolean).join('\n');
        return (
            <td key={month} style={{ width: 58, minWidth: 58 }}
                className={`border-l border-slate-100 px-0.5 py-1 text-center ${overMonths.includes(month) ? 'bg-rose-50/60' : ''} ${landing.includes(month) ? 'bg-emerald-200' : isTarget ? 'bg-emerald-50 outline-dashed outline-1 outline-emerald-400' : dragRow && !planned ? 'opacity-40' : ''}`}
                onDragOver={event => { if (isTarget) { event.preventDefault(); setHover(month); } }}
                onDragLeave={() => setHover(current => (current === month ? null : current))}
                onDrop={event => {
                    if (!isTarget || !drag) return;
                    event.preventDefault();
                    onMove(row, drag.from, month);
                    setDrag(null); setHover(null);
                }}>
                {(planned || locked) && (
                    <span draggable={movable} title={title} data-testid={`chip-${row.controlCode}-${month}`}
                        onDragStart={event => {
                            event.dataTransfer.effectAllowed = 'move';
                            event.dataTransfer.setData('text/plain', `${row.controlId}:${month}`);
                            setDrag({ controlId: row.controlId, from: month, targets: allowedTargets(row, months, month, { year }) });
                        }}
                        onDragEnd={() => { setDrag(null); setHover(null); }}
                        className={`inline-flex min-w-[2.6rem] items-center justify-center gap-0.5 rounded border px-1 py-0.5 text-[10px] font-semibold ${tone} ${movable ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'}`}>
                        {locked && <span aria-hidden>🔒</span>}
                        {test ? test.testNo.split('-').at(-1) : 'Plan'}
                    </span>
                )}
                {isTarget && hover === month && drag && <div className="mt-0.5 text-[9px] font-medium text-emerald-800">{lastBusinessDay(year, month)}</div>}
            </td>
        );
    };

    return (
        <div className="overflow-auto rounded-lg border border-slate-200" style={{ maxHeight: '68vh' }}>
            <table className="border-separate border-spacing-0 text-xs" style={{ tableLayout: 'fixed' }}>
                <thead className="sticky top-0 z-10 bg-slate-50">
                    <tr>
                        {COLUMNS.map(col => (
                            <th key={col.key} scope="col" style={{ ...cellStyle(col), ...(col.sticky ? { zIndex: 3 } : {}) }}
                                className={`relative border-b border-slate-200 bg-slate-50 px-2 py-2 font-semibold text-slate-600 ${col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left'}`}>
                                {col.key === 'select'
                                    ? <input type="checkbox" aria-label={editable ? 'Tüm kontrolleri seç' : 'Tüm planlı kontrolleri seç'} checked={allSelected} disabled={!selectable.length}
                                        onChange={event => onSelect(new Set(event.target.checked ? selectable : []))} />
                                    : /^m\d+$/.test(col.key) ? MSHORT[Number(col.key.slice(1)) - 1] : col.label}
                                {col.resizable && <span role="separator" aria-label={`${col.label} kolon genişliği`}
                                    onMouseDown={event => { event.preventDefault(); resize.current = { key: col.key, startX: event.clientX, startWidth: width(col) }; }}
                                    className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-blue-300" />}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(row => {
                        const changed = !!changes[row.controlId];
                        const pStatus = planningStatus(row, changed);
                        const gen = generationStatus(row);
                        const missing = missingFields(row);
                        // Sabit (sticky) kolonlar opak olmalı: yarı saydam zemin yatay kaydırmada alttaki hücreleri gösterir.
                        const rowBg = selected.has(row.controlId) ? 'bg-blue-50' : changed ? 'bg-violet-50' : 'bg-white';
                        return (
                            <tr key={row.controlId} data-testid={`calendar-row-${row.controlCode}`} className="group">
                                <td style={cellStyle(COLUMNS[0])} className={`border-b border-slate-100 px-2 text-center ${rowBg}`}>
                                    <input type="checkbox" aria-label={`${row.code} seç`} checked={selected.has(row.controlId)} disabled={!canSelect(row)}
                                        onChange={event => { const next = new Set(selected); if (event.target.checked) next.add(row.controlId); else next.delete(row.controlId); onSelect(next); }} />
                                </td>
                                <td style={cellStyle(COLUMNS[1])} className={`border-b border-slate-100 px-2 py-1.5 ${rowBg}`}>
                                    <Link href={`/controls/${row.controlId}`} className="font-semibold text-blue-700 hover:underline">{row.code}</Link>
                                </td>
                                <td style={cellStyle(COLUMNS[2])} className={`border-b border-r border-slate-100 px-2 py-1.5 ${rowBg}`}>
                                    <div className="truncate font-medium text-slate-800" title={row.name}>{row.name}</div>
                                    {editable && <button type="button" onClick={() => props.onEditSettings(row)}
                                        aria-label={`${row.code} planlama bilgilerini düzenle`}
                                        className="text-left text-[11px] text-blue-700 hover:underline">Planlama bilgileri</button>}
                                </td>
                                <td style={cellStyle(COLUMNS[3])} className="border-b border-slate-100 px-2 py-1.5"><div className="truncate text-slate-600" title={row.description}>{row.description || '—'}</div></td>
                                <td style={cellStyle(COLUMNS[4])} className="border-b border-slate-100 px-2 py-1.5"><div className="truncate">{names.dir(row.directorateId)}</div></td>
                                <td style={cellStyle(COLUMNS[5])} className="border-b border-slate-100 px-2 py-1.5"><div className="truncate">{row.orgUnitId ? names.unit(row.orgUnitId) : '—'}</div></td>
                                <td style={cellStyle(COLUMNS[6])} className="border-b border-slate-100 px-2 py-1.5 whitespace-nowrap">{row.freqName}</td>
                                <td style={cellStyle(COLUMNS[7])} className="border-b border-slate-100 px-1 py-1">{controllerSelect(row, 'assigneeId')}</td>
                                <td style={cellStyle(COLUMNS[8])} className="border-b border-slate-100 px-1 py-1">{controllerSelect(row, 'secondControllerId')}</td>
                                <td style={cellStyle(COLUMNS[9])} className="border-b border-slate-100 px-2 py-1.5 text-right tabular-nums" title="Bir test için tahmini toplam süre (hazırlık + uygulama + değerlendirme + ikinci kontrolcü)">{row.unitTotal > 0 ? n1(row.unitTotal) : '—'}</td>
                                {MONTHS.map((_, index) => monthCell(row, index + 1))}
                                <td className="border-b border-l border-slate-100 px-2 py-1.5 text-center font-semibold tabular-nums">{row.inScope ? testMonths(row, changes[row.controlId]).length : '—'}</td>
                                <td className="border-b border-slate-100 px-2 py-1.5">
                                    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${PLANNING_TONE[pStatus]}`}
                                        title={pStatus === 'INCOMPLETE' ? `Eksik: ${missing.join(', ')}` : undefined}>{PLANNING_STATUS_LABEL[pStatus]}</span>
                                </td>
                                <td className="border-b border-slate-100 px-2 py-1.5 text-[11px]">
                                    {gen.status === 'NA' ? '—' : gen.status === 'NONE' ? <span className="text-slate-500">Üretilmedi</span>
                                        : gen.status === 'PARTIAL' ? <span className="text-amber-700">Kısmen ({gen.generated}/{gen.planned})</span>
                                            : <span className="text-emerald-700">Üretildi ({gen.generated})</span>}
                                </td>
                                <td className="border-b border-slate-100 px-1 py-1">
                                    {editable && row.inScope && (
                                        <div className="flex flex-col gap-0.5">
                                            <button type="button" onClick={() => props.onMonthAssignments(row)} className="text-left text-[11px] text-blue-700 hover:underline">Aya özel kontrolcü</button>
                                            {year <= new Date().getFullYear() && <button type="button" onClick={() => props.onRetrospective(row)} className="text-left text-[11px] text-blue-700 hover:underline">Geçmiş dönem isteği</button>}
                                        </div>
                                    )}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
