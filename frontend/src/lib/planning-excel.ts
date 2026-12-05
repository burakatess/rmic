/**
 * BTİK planlama Excel işlemleri (tarayıcı): şablon üretimi, güvenli okuma ve dışa aktarımlar.
 * Güvenlik: yalnız .xlsx (ZIP imzası), boyut/satır sınırı, formül içeren hücre REDDEDİLİR, köprüler yok sayılır;
 * dışa aktarımda =, +, -, @ ile başlayan metinler formül olarak yorumlanmasın diye ' ile kaçışlanır.
 * Asıl doğrulama sunucudadır (planning-import.service) — buradaki kontroller ilk savunma katmanıdır.
 */
import { addAoaSheet, cellText, downloadWorkbook, newWorkbook, readWorkbook } from './xlsx-io';
import type { DataValidation } from 'exceljs';
import type { Workbook, Worksheet } from './xlsx-io';
import type { FieldMeta, PlanningAnalysis } from '@/types/planning';

export const SHEETS = { entry: '01 – Kontrol Girişi', guide: '02 – Kullanım Rehberi', params: '03 – Geçerli Parametreler', sample: '04 – Örnek Kayıtlar', links: '05 – Mevzuat ve Risk Eşleştirme', info: '06 – Şablon Bilgileri' };

/** Formül enjeksiyonuna karşı hücre kaçışı. */
export const safe = (v: unknown): unknown => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const safeRows = (aoa: unknown[][]) => aoa.map((r) => r.map(safe));

export interface ParsedImport { rows: Record<string, string>[]; links: Record<string, string>[]; templateVersion: string | null; kind: string | null; year: number | null; fileHash: string; errors: string[] }

async function sha256(buf: ArrayBuffer) {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Dosyayı güvenli okur. Formül içeren hücre, eksik sayfa veya sınır aşımı `errors` olarak döner (yükleme durur). */
export async function parseImportFile(file: File, limits: { maxMb: number; maxRows: number }): Promise<ParsedImport> {
    const errors: string[] = [];
    const empty = { rows: [], links: [], templateVersion: null, kind: null, year: null, fileHash: '' };
    if (!/\.xlsx$/i.test(file.name)) return { ...empty, errors: ['Yalnız .xlsx dosyası kabul edilir (.xls, .xlsm, .csv desteklenmez).'] };
    if (file.size > limits.maxMb * 1024 * 1024) return { ...empty, errors: [`Dosya boyutu sınırı aşıldı (${(file.size / 1048576).toFixed(1)} MB > ${limits.maxMb} MB).`] };
    const buf = await file.arrayBuffer();
    const sig = new Uint8Array(buf.slice(0, 4));
    if (!(sig[0] === 0x50 && sig[1] === 0x4b && sig[2] === 0x03 && sig[3] === 0x04)) return { ...empty, errors: ['Dosya geçerli bir Excel (.xlsx) dosyası değil.'] };
    let wb;
    try { wb = await readWorkbook(buf); } catch { return { ...empty, errors: ['Dosya okunamadı veya bozuk.'] }; }
    const entry = wb.getWorksheet(SHEETS.entry) ?? wb.worksheets[0];
    if (!entry) return { ...empty, errors: ['Kontrol girişi sayfası bulunamadı.'] };
    const read = (ws: any, label: string) => {
        const out: Record<string, string>[] = [];
        let headers: string[] = [];
        ws.eachRow({ includeEmpty: false }, (row: any, rowNumber: number) => {
            const vals: string[] = [];
            const width = Math.max(row.cellCount, headers.length);
            for (let c = 1; c <= width; c++) {
                const cell = row.getCell(c);
                if (cell.formula || cell.sharedFormula || (cell.value && typeof cell.value === 'object' && ('formula' in cell.value || 'sharedFormula' in cell.value))) {
                    errors.push(`${label} sayfası satır ${rowNumber}, sütun ${c}: formül içeren hücre kabul edilmez (değer olarak yapıştırınız).`);
                }
                const v = cell.value;
                vals.push(v instanceof Date ? v.toISOString().slice(0, 10)
                    : v && typeof v === 'object' && 'hyperlink' in v ? String((v as any).text ?? '') : cellText(v));
            }
            if (rowNumber === 1 || !headers.length) { headers = vals.map((h) => h.trim()); return; }
            if (vals.every((x) => x.trim() === '')) return;
            const o: Record<string, string> = {};
            headers.forEach((h, i) => { if (h) o[h] = (vals[i] ?? '').trim(); });
            out.push(o);
        });
        return out;
    };
    const rows = read(entry, 'Kontrol girişi');
    const linksWs = wb.getWorksheet(SHEETS.links);
    const links = linksWs ? read(linksWs, 'Eşleştirme') : [];
    if (rows.length > limits.maxRows) errors.push(`Satır sınırı aşıldı (${rows.length} > ${limits.maxRows}).`);
    let templateVersion: string | null = null, kind: string | null = null, year: number | null = null;
    const info = wb.getWorksheet(SHEETS.info);
    info?.eachRow((row: any) => {
        const k = cellText(row.getCell(1).value).trim(), v = cellText(row.getCell(2).value).trim();
        if (k === 'Şablon sürümü') templateVersion = v;
        if (k === 'Şablon türü') kind = v;
        if (k === 'Planlama yılı' && v) year = Number(v);
    });
    return { rows, links, templateVersion, kind, year, fileHash: await sha256(buf), errors };
}

export interface PlanningTemplateReference {
    templateVersion: string;
    year: number;
    maxRows: number;
    operations: string[];
    inventoryOperations: string[];
    inventoryColumns: string[];
    planColumns: string[];
    fields: FieldMeta[];
    linkColumns: string[];
    paramGroups: { code: string; name: string }[];
    params: { group: string; code: string; name: string; parentCode?: string | null }[];
    gmys: { name: string; code: string | null }[];
    directorates: { name: string; code: string | null; gmy: string }[];
    orgUnits: { name: string; directorate: string }[];
    team: { name: string; email: string }[];
    /** Şablon açılır listeleri: test yürütme (birinci) / test onay (ikinci) izni olan aktif kullanıcılar. */
    controllers?: { assignee: { name: string; email: string }[]; secondController: { name: string; email: string }[] };
    regulations: { code: string; articles: string[] }[];
    frequencies: Record<string, string>;
    natures: Record<string, string>;
}

function addTemplateValidation(wb: Workbook, entry: Worksheet, columns: string[], ref: PlanningTemplateReference, rowCount: number) {
    // Aralık adları uzun listelerde Excel'in hücre içi 255 karakter sınırını önler.
    const lookup = wb.addWorksheet('SecimListeleri', { state: 'veryHidden' });
    const header = (title: string) => columns.indexOf(title) + 1;
    const column = (title: string) => entry.getColumn(header(title)).letter;
    let nextLookupColumn = 1;
    const range = (name: string, values: string[], mapTo?: string[]) => {
        const col = nextLookupColumn;
        nextLookupColumn += mapTo ? 2 : 1;
        values.forEach((value, index) => {
            lookup.getCell(index + 1, col).value = value;
            if (mapTo) lookup.getCell(index + 1, col + 1).value = mapTo[index];
        });
        const first = lookup.getColumn(col).letter;
        const last = lookup.getColumn(col + (mapTo ? 1 : 0)).letter;
        wb.definedNames.add(`SecimListeleri!$${first}$1:$${last}$${Math.max(1, values.length)}`, name);
        return name;
    };
    const distinct = (values: string[]) => [...new Set(values.filter(Boolean))];
    const endRow = Math.max(ref.maxRows, rowCount) + 1;
    const apply = (title: string, definition: DataValidation) => {
        if (!header(title)) return;
        const letter = column(title);
        // ExcelJS supports range-based validations on the worksheet. Its Worksheet type omits this API.
        (entry as Worksheet & { dataValidations: { add(address: string, rule: DataValidation): void } }).dataValidations.add(
            `${letter}2:${letter}${endRow}`, {
                ...definition, allowBlank: true, showErrorMessage: true, errorStyle: 'stop', errorTitle: 'Geçersiz değer',
            },
        );
    };
    const list = (title: string, formula: string) => apply(title, {
        type: 'list', formulae: [formula], error: 'Açılır listeden bir değer seçin.',
    });
    const valuesFor = (group: string) => ref.params.filter(param => param.group === group);
    const names = (group: string) => valuesFor(group).map(param => param.name);
    const flatLists: Record<string, string[]> = {
        'İşlem Türü': header('Kontrol Tanımı') ? ref.inventoryOperations : ref.operations,
        'GMY': ref.gmys.map(unit => unit.name),
        'Kontrol Alanı': names('ALAN'),
        'Kontrol Türü': names('TUR'),
        'Kontrol Niteliği': Object.values(ref.natures),
        'Kontrol Yöntemi': names('YONTEM'),
        'Kontrol Sıklığı': Object.values(ref.frequencies),
        'Teknik Derinlik': valuesFor('DERINLIK').map(param => param.code),
        'İkinci Kontrolcü Gerekli': ['Evet', 'Hayır'],
        'Birinci Kontrolcü': (ref.controllers?.assignee ?? ref.team).map(user => user.email),
        'İkinci Kontrolcü': (ref.controllers?.secondController ?? ref.team).map(user => user.email),
    };
    for (const [title, values] of Object.entries(flatLists)) {
        if (header(title) && values.length) list(title, range(`Secenek_${nextLookupColumn}`, distinct(values)));
    }

    const linkedList = (title: string, parentTitle: string, prefix: string, values: { parent: string; value: string }[]) => {
        if (!header(title) || !header(parentTitle) || !values.length) return;
        const parents = distinct(values.map(item => item.parent));
        const all = range(`${prefix}_Tumu`, distinct(values.map(item => item.value)));
        const empty = range(`${prefix}_Bos`, []);
        const childRanges = parents.map((parent, index) => range(
            `${prefix}_${index + 1}`, distinct(values.filter(item => item.parent === parent).map(item => item.value)),
        ));
        const mapping = parents.length ? range(`${prefix}_Esleme`, parents, childRanges) : null;
        const parentCell = `$${column(parentTitle)}2`;
        // VLOOKUP treats * and ? as wildcards. Escape the selected label before looking it up.
        const exactParent = `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(${parentCell},"~","~~"),"*","~*"),"?","~?")`;
        const formula = mapping ? `INDIRECT(IF(${parentCell}="","${all}",IFERROR(VLOOKUP(${exactParent},${mapping},2,FALSE),"${empty}")))` : all;
        list(title, formula);
    };
    linkedList('Direktörlük', 'GMY', 'SecenekDirektorluk', ref.directorates.map(dir => ({ parent: dir.gmy, value: dir.name })));
    linkedList('Birim', 'Direktörlük', 'SecenekBirim', ref.orgUnits.map(unit => ({ parent: unit.directorate, value: unit.name })));
    const areaNames = new Map(valuesFor('ALAN').map(area => [area.code, area.name]));
    linkedList('Kontrol Alt Alanı', 'Kontrol Alanı', 'SecenekAltAlan', valuesFor('ALTALAN').map(area => ({
        parent: areaNames.get(area.parentCode ?? '') ?? '', value: area.name,
    })));

    for (const title of ['Hazırlık Süresi (Saat)', 'Uygulama Süresi (Saat)', 'Değerlendirme Süresi (Saat)', 'İkinci Kontrolcü Süresi (Saat)']) {
        apply(title, { type: 'decimal', operator: 'greaterThanOrEqual', formulae: [0], error: 'Sıfır veya pozitif bir saat değeri girin.' });
    }
    for (const title of ['Kontrol Kodu', 'Planlanan Aylar']) {
        if (header(title)) entry.getColumn(header(title)).numFmt = '@';
    }
}

/** Boş/örnekli import şablonu: giriş sayfası, rehber, geçerli parametreler, örnek kayıtlar, eşleştirme ve şablon bilgileri. */
export async function downloadTemplate(kind: 'CONTROL_INVENTORY' | 'ANNUAL_PLAN', ref: PlanningTemplateReference, prefill?: Record<string, unknown>[], links: Record<string, unknown>[] = []) {
    const wb = await newWorkbook();
    const cols: string[] = kind === 'CONTROL_INVENTORY' ? ref.inventoryColumns : ref.planColumns;
    const fields: FieldMeta[] = ref.fields;
    const byTpl = new Map(fields.map((f) => [f.template, f]));
    const entry = addAoaSheet(wb, SHEETS.entry, safeRows([cols, ...(prefill ?? []).map((r) => cols.map((c) => r[c] ?? ''))]), { widths: cols.map((c) => Math.min(60, Math.max(14, c.length + 4))), autoFilter: true });
    entry.views = [{ state: 'frozen', ySplit: 1 }];
    if (entry.autoFilter && typeof entry.autoFilter !== 'string') {
        entry.autoFilter.to = { row: Math.max(ref.maxRows, prefill?.length ?? 0) + 1, column: cols.length };
    }
    const header = entry.getRow(1);
    header.height = 36;
    header.eachCell(cell => {
        cell.alignment = { vertical: 'middle', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    });
    cols.forEach((c, i) => { const f = byTpl.get(c); if (f) entry.getCell(1, i + 1).note = `${f.description}\nZorunlu: ${f.required}. Kabul edilen: ${f.values}. Örnek: ${f.example}`; });
    addAoaSheet(wb, SHEETS.guide, safeRows([['Sütun', 'Açıklama', 'Zorunlu', 'Veri tipi', 'Kabul edilen değerler', 'Örnek', 'Boş bırakılırsa', 'Güncellenebilir'],
        ...cols.map((c) => {
            const f = byTpl.get(c);
            return [c, f?.description, f?.required, f?.type, f?.values, f?.example, f?.whenEmpty, f?.updatable];
        }),
        [], ['Kurallar'], [kind === 'CONTROL_INVENTORY'
            ? '• EKLE işlemi için Kontrol Kodu boş bırakılır. GÜNCELLE işlemi için mevcut kod girilir.'
            : '• Yıllık plan işlemlerinde mevcut Kontrol Kodu zorunludur.'],
        ...(kind === 'CONTROL_INVENTORY' ? [['• Birinci ve İkinci Kontrolcü isteğe bağlıdır. Doluysa kontrol seçili yılın plan taslağına bu kontrolcülerle eklenir; boşsa yalnız envantere yazılır. Plan onay sürecindeyken kontrolcü girilemez.']] : []), ['• Liste hücrelerini açılır menüden seçin. Önce GMY ve direktörlüğü, sonra birimi seçin. Alt alan listesini Kontrol Alanı belirler.'],
        ['• Formül içeren hücreler reddedilir; değerleri düz metin veya sayı olarak giriniz.'],
        ['• Dosya önce doğrulanır ve ön izlenir; onay vermeden hiçbir kayıt değişmez. “Tümü ya da hiçbiri” modunda tek hata tüm aktarımı durdurur.'],
        ['• Aynı dosyayı ikinci kez yüklemek mükerrer kayıt oluşturmaz (EKLE satırları aynı tanım + direktörlük + sıklık kontrolüyle reddedilir).'],
        ...(kind === 'ANNUAL_PLAN' ? [['• Yıllık plan importu taslağa yazılır; onaylanmış geçmiş yıl planları değiştirilemez. PASİF ET = kontrolü bu yılın planı dışında bırak.']] : [])]),
        { widths: [28, 70, 10, 12, 40, 24, 36, 16] });
    const p: unknown[][] = [['Grup', 'Kod', 'Ad', 'Üst kod']];
    for (const x of ref.params) p.push([ref.paramGroups.find((g) => g.code === x.group)?.name ?? x.group, x.code, x.name, x.parentCode ?? '']);
    p.push([], ['Kontrol Sıklığı', '', Object.values(ref.frequencies).join(', ')], ['Kontrol Niteliği', '', Object.values(ref.natures).join(', ')], []);
    p.push(['GMY', 'Kod', 'Ad'], ...ref.gmys.map(unit => ['GMY', unit.code ?? '', unit.name]), []);
    p.push(['Direktörlük', 'Kod', 'Ad', 'GMY'], ...ref.directorates.map((d: any) => ['Direktörlük', d.code ?? '', d.name, d.gmy]));
    p.push([], ['Birim', '', 'Ad', 'Direktörlük'], ...ref.orgUnits.map((u: any) => ['Birim', '', u.name, u.directorate]));
    if (ref.controllers) {
        p.push([], ['Birinci Kontrolcü (e-posta)', '', 'Ad'], ...ref.controllers.assignee.map(u => ['Birinci Kontrolcü', u.email, u.name]));
        p.push([], ['İkinci Kontrolcü (e-posta)', '', 'Ad'], ...ref.controllers.secondController.map(u => ['İkinci Kontrolcü', u.email, u.name]));
    } else if (kind === 'ANNUAL_PLAN') p.push([], ['Ekip (kontrolcü e-postası)', '', 'Ad'], ...ref.team.map((t: any) => ['Ekip', t.email, t.name]));
    addAoaSheet(wb, SHEETS.params, safeRows(p), { widths: [26, 30, 60, 26], autoFilter: true });
    const sample = kind === 'CONTROL_INVENTORY'
        ? { 'İşlem Türü': 'EKLE', 'Kontrol Tanımı': 'Yedekleme işleri günlük olarak izlenmektedir.', 'GMY': ref.directorates[0]?.gmy ?? '', 'Direktörlük': ref.directorates[0]?.name ?? '', 'Kontrol Alanı': ref.params.find((x: any) => x.group === 'ALAN')?.name ?? '', 'Kontrol Türü': ref.params.find((x: any) => x.group === 'TUR')?.name ?? '', 'Kontrol Sıklığı': '3 Aylık', 'Teknik Derinlik': '2', 'Planlanan Aylar': '3,6,9,12', 'Kontrol Niteliği': 'Tespit edici' }
        : { 'İşlem Türü': 'GÜNCELLE', 'Kontrol Kodu': `${ref.year}-BTK-0001`, 'Kontrol Sıklığı': 'Aylık', 'Birinci Kontrolcü': ref.team[0]?.email ?? '', 'İkinci Kontrolcü': ref.team[1]?.email ?? '' };
    addAoaSheet(wb, SHEETS.sample, safeRows([cols, cols.map((c) => (sample as any)[c] ?? '')]), { widths: cols.map(() => 18) });
    if (kind === 'CONTROL_INVENTORY') {
        addAoaSheet(wb, SHEETS.links, safeRows([
            ref.linkColumns, ...links.map(link => ref.linkColumns.map(column => link[column] ?? '')),
        ]), { widths: [22, 14, 30, 14, 40, 24], autoFilter: true });
    }
    addAoaSheet(wb, SHEETS.info, [['Alan', 'Değer'], ['Şablon sürümü', ref.templateVersion], ['Şablon türü', kind], ...(kind === 'ANNUAL_PLAN' ? [['Planlama yılı', String(ref.year)]] : []), ['Oluşturma', new Date().toISOString()]], { widths: [22, 40] });
    addTemplateValidation(wb, entry, cols, ref, prefill?.length ?? 0);
    await downloadWorkbook(wb, `${kind === 'CONTROL_INVENTORY' ? 'Kontrol_Envanteri' : `Yillik_Plan_${ref.year}`}_Sablon.xlsx`);
}

/** Import hata/sonuç raporu. */
export async function downloadImportReport(result: any, fileName: string) {
    const wb = await newWorkbook();
    addAoaSheet(wb, 'Özet', safeRows([['Gösterge', 'Değer'], ...Object.entries(result.summary ?? {}).filter(([, v]) => typeof v !== 'object').map(([k, v]) => [k, v])]), { widths: [24, 14] });
    addAoaSheet(wb, 'Satırlar', safeRows([['Satır', 'İşlem', 'Sonuç', 'Kontrol Kodu', 'Seviye', 'Alan', 'Mesaj'],
        ...result.rows.flatMap((r: any) => (r.issues.length ? r.issues : [{ level: '', field: '', msg: '' }]).map((i: any) => [r.rowNo, r.op, r.action, r.controlCode ?? '', i.level, i.field, i.msg]))]), { widths: [8, 12, 12, 16, 10, 18, 80], autoFilter: true });
    if (result.links?.length) addAoaSheet(wb, 'Eşleştirmeler', safeRows([['Satır', 'Tür', 'Kontrol', 'Hedef', 'Durum'], ...result.links.map((l: any) => [l.rowNo, l.kind, l.controlRef, `${l.refCode} ${l.article ?? ''}`, l.error ?? (l.exists ? 'Zaten var' : 'Eklenecek')])]));
    await downloadWorkbook(wb, fileName);
}

/** Planlama analizleri ve matrisleri (çok sayfalı rapor; grafik içermez). */
export async function downloadAnalysis(a: PlanningAnalysis, nm: { dir: (id: string | null) => string; freq: (c: string) => string; staffName: (id: string | null) => string; param: (g: string, c: string | null) => string }) {
    const wb = await newWorkbook();
    const t = a.totals;
    addAoaSheet(wb, 'Özet', safeRows([['Gösterge', 'Değer'], ['Yıl', a.year], ['Plan durumu', a.yearInfo.planStatusLabel], ['Plandaki kontrol', t.active], ['Yıllık tekrar', t.exec], ['İş yükü (s)', round(t.workload)], ['1. kontrolcü (s)', round(t.firstWL)], ['2. kontrolcü (s)', round(t.secondWL)], ['Adam/gün', round(t.manDays)], ['Ekip', t.teamSize], ['Kapasite (s)', round(t.capacity)], ['Kullanım', round(t.util, 4)], [], ['Uyarılar'], ...a.warnings.map((w) => [w.level, w.msg])]), { widths: [28, 60] });
    addAoaSheet(wb, 'Aylık', [['Ay', 'Tekrar', 'Farklı kontrol', '1. (s)', '2. (s)', 'Toplam (s)', 'Kapasite (s)', 'Kullanım'], ...a.monthly.map((m) => [m.name, m.exec, m.distinct, round(m.first), round(m.second), round(m.wl), round(m.cap), round(m.util, 4)])], { autoFilter: true });
    addAoaSheet(wb, 'Kapasite', safeRows([['Personel', 'Kapasite (s)', '1. (s)', '2. (s)', 'Toplam (s)', 'Kullanım', 'Kalan (s)'], ...a.staff.filter((s) => s.teamMember).map((s) => [s.name, round(s.cap.capacity), round(s.firstWL), round(s.secondWL), round(s.total), round(s.util, 4), round(s.remaining)])]));
    for (const [dim, title, lab] of [['frequency', 'Periyot', (k: string) => nm.freq(k)], ['directorate', 'Direktörlük', (k: string) => nm.dir(k)], ['area', 'Kategori', (k: string) => a.by.area[k]?.name ?? k]] as const) {
        addAoaSheet(wb, title, safeRows([[title, 'Kontrol', 'Tekrar', 'İş yükü (s)'], ...Object.values(a.by[dim]).map((g) => [lab(g.key), g.count, g.exec, round(g.wl)])]), { autoFilter: true });
    }
    addAoaSheet(wb, 'Plan', safeRows([['Kod', 'Kontrol', 'Direktörlük', 'Periyot', 'Aylar', 'Yıllık tekrar', 'Birim süre (s)', 'İş yükü (s)', '1. kontrolcü', '2. kontrolcü', 'Kapsamda', 'Eksik veri'],
        ...a.rows.map((r) => [r.code, r.name, nm.dir(r.directorateId), nm.freq(r.frequency), r.months.join(','), r.annual, round(r.unitTotal), round(r.workload), nm.staffName(r.assigneeId), r.unit.ik > 0 ? nm.staffName(r.secondControllerId) : '', r.inScope ? 'Evet' : 'Hayır', r.missing.join(' | ')])]), { autoFilter: true });
    const byId = new Map(a.rows.map((r) => [r.controlId, r]));
    addAoaSheet(wb, 'Risk Matrisi', safeRows([['Risk', 'Risk adı', 'Seviye', 'Plandaki kontrol', 'Kontroller'], ...a.lookups.risks.map((r) => {
        const cs = a.rows.filter((c) => c.inScope && c.riskIds.includes(r.id));
        return [r.riskId, r.name, r.dogalRiskSeviyesi ?? '', cs.length, cs.map((c) => c.code).join(', ')];
    })]), { autoFilter: true });
    addAoaSheet(wb, 'Mevzuat Kapsamı', safeRows([['Mevzuat', 'Madde', 'Kontrol', 'İş yükü (s)', 'Kontroller'], ...a.coverage.byArticle.map((x) => [x.regulationName, x.articleCode, x.count, round(x.wl), x.controlIds.map((id) => byId.get(id)?.code).join(', ')])]), { autoFilter: true });
    await downloadWorkbook(wb, `Kontrol_Planlama_Analiz_${a.year}.xlsx`);
}

/** Yıllık kontrol takvimi (kontrol × ay). */
export async function downloadCalendar(a: PlanningAnalysis, nm: { dir: (id: string | null) => string; freq: (c: string) => string }) {
    const wb = await newWorkbook();
    const M = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
    const rows = a.rows.filter((r) => r.inScope);
    addAoaSheet(wb, `Takvim ${a.year}`, safeRows([['Kod', 'Kontrol', 'Direktörlük', 'Periyot', ...M, 'Yıllık', 'İş yükü (s)'],
        ...rows.map((r) => [r.code, r.name, nm.dir(r.directorateId), nm.freq(r.frequency), ...r.counts.map((c) => c || ''), r.annual, round(r.workload)]),
        [], ['Toplam uygulama', '', '', '', ...a.monthly.map((m) => m.exec), a.totals.exec], ['İş yükü (s)', '', '', '', ...a.monthly.map((m) => round(m.wl)), '', round(a.totals.workload)],
        ['Kapasite (s)', '', '', '', ...a.monthly.map((m) => round(m.cap)), '', round(a.totals.capacity)]]), { autoFilter: true, widths: [14, 60, 30, 10, ...M.map(() => 6), 8, 12] });
    await downloadWorkbook(wb, `Kontrol_Takvimi_${a.year}.xlsx`);
}

export async function downloadDictionary(fields: FieldMeta[], groups: any[]) {
    const wb = await newWorkbook();
    addAoaSheet(wb, 'Veri Sözlüğü', safeRows([['Alan', 'Excel sütunu', 'Bölüm', 'Açıklama', 'Veri tipi', 'Zorunlu', 'Kabul edilen değerler', 'Örnek', 'Boşsa', 'Güncellenebilir', 'İlgili ekranlar'],
        ...fields.map((f) => [f.label, f.template, f.section, f.description, f.type, f.required, f.values, f.example, f.whenEmpty, f.updatable, f.screens])]), { autoFilter: true, widths: [26, 26, 14, 70, 12, 10, 40, 24, 36, 16, 36] });
    addAoaSheet(wb, 'Parametre Grupları', safeRows([['Kod', 'Ad', 'Kategori', 'Açıklama'], ...groups.map((g) => [g.code, g.name, g.category, g.description])]), { widths: [14, 30, 18, 90] });
    await downloadWorkbook(wb, 'Kontrol_Planlama_Veri_Sozlugu.xlsx');
}

function round(v: number, d = 2) { const p = 10 ** d; return Math.round((v + Number.EPSILON) * p) / p; }

export async function downloadOperationalTests(
    rows: { testNo: string; control: { name: string }; plannedDate: string; status: string; year?: number | null }[],
    year: number | 'all',
) {
    const workbook = await newWorkbook();
    addAoaSheet(workbook, 'Kontrol Testleri', safeRows([
        ['Test Kodu', 'Kontrol Adı', 'Yıl', 'Planlanan Tarih', 'Durum'],
        ...rows.map(row => [row.testNo, row.control.name, row.year ?? '', row.plannedDate.slice(0, 10), row.status]),
    ]), { autoFilter: true, widths: [24, 55, 10, 18, 24] });
    await downloadWorkbook(workbook, `Kontrol_Testleri_${year === 'all' ? 'Tum_Yillar' : year}.xlsx`);
}
