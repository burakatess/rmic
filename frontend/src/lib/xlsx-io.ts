/**
 * Tarayıcıda Excel okuma/yazma — ExcelJS (SheetJS/xlsx'in bilinen açıkları nedeniyle 2026-11'de
 * değiştirildi). ExcelJS büyük olduğundan YALNIZ kullanıldığı anda dinamik import ile yüklenir.
 * Yalnız .xlsx (OOXML) okunur; eski ikili .xls desteklenmez.
 */
import type { CellValue, Workbook, Worksheet } from 'exceljs';

export type { Workbook, Worksheet };

export async function newWorkbook(): Promise<Workbook> {
    const { Workbook: WB } = await import('exceljs');
    return new WB();
}

export async function readWorkbook(file: File | ArrayBuffer): Promise<Workbook> {
    const buf = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
    try {
        const wb = await newWorkbook();
        await wb.xlsx.load(buf);
        return wb;
    } catch (err) {
        // openpyxl vb. araçlarla kaydedilen dosyalar ExcelJS'in açamadığı bir paket düzeni kullanır
        // (mutlak ilişki hedefleri, xl/comments/comment1.xml gibi not yolları). Onarılıp bir kez daha denenir.
        const repaired = await repairPackageForExcelJs(buf);
        if (!repaired) throw err;
        const wb = await newWorkbook();
        await wb.xlsx.load(repaired);
        return wb;
    }
}

/** `a/b/` dizininden `/a/c/d.xml` hedefine göreli yol: `../c/d.xml`. */
export function relativeTarget(baseDir: string, absolute: string): string {
    const from = baseDir.split('/').filter(Boolean);
    const to = absolute.split('/').filter(Boolean);
    let i = 0;
    while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
    return [...Array(from.length - i).fill('..'), ...to.slice(i)].join('/');
}

const COMMENT_REL = /\/relationships\/(comments|vmlDrawing)"/;

/**
 * ExcelJS'in okuyamadığı paket düzenini onarır; değişiklik yoksa null döner.
 * - .rels dosyalarındaki mutlak dahili hedefler göreli yapılır.
 * - Sayfa notları (comments + vmlDrawing) ExcelJS yalnız kendi yazdığı yollarda (xl/commentsN.xml) tanır;
 *   başka yoldaki not ilişkileri ve sayfadaki legacyDrawing başvurusu kaldırılır. Hücre değerleri korunur,
 *   yalnız hücre notları okunmaz (içe aktarma notları kullanmaz).
 */
export async function repairPackageForExcelJs(buf: ArrayBuffer): Promise<ArrayBuffer | null> {
    const { default: JSZip } = await import('jszip');
    let zip: InstanceType<typeof JSZip>;
    try { zip = await JSZip.loadAsync(buf); } catch { return null; }
    let changed = false;
    for (const name of Object.keys(zip.files).filter(n => n.endsWith('.rels'))) {
        // "xl/worksheets/_rels/sheet1.xml.rels" → kaynak parçanın dizini "xl/worksheets/"
        const baseDir = name.replace(/_rels\/[^/]+$/, '');
        const xml = await zip.file(name)!.async('string');
        const dropped: string[] = [];
        let fixed = xml.replace(/<Relationship\b[^>]*?(?:\/>|>\s*<\/Relationship>)/g, rel => {
            if (/TargetMode\s*=\s*"External"/i.test(rel)) return rel;
            const absolute = /Target\s*=\s*"\/([^"]*)"/.exec(rel);
            const target = absolute ? relativeTarget(baseDir, `/${absolute[1]}`) : /Target\s*=\s*"([^"]*)"/.exec(rel)?.[1] ?? '';
            if (COMMENT_REL.test(rel) && !/^\.\.\/(comments\d+\.xml|drawings\/vmlDrawing\d+\.vml)$/.test(target)) {
                const id = /Id\s*=\s*"([^"]*)"/.exec(rel)?.[1];
                if (id) dropped.push(id);
                return '';
            }
            return absolute ? rel.replace(/Target\s*=\s*"\/[^"]*"/, `Target="${target}"`) : rel;
        });
        if (fixed === xml) continue;
        zip.file(name, fixed);
        changed = true;
        // Kaldırılan ilişkiye başvuran <legacyDrawing r:id="…"/> sayfadan da çıkarılır.
        const part = name.replace(/_rels\/([^/]+)\.rels$/, '$1');
        const partFile = dropped.length ? zip.file(part) : null;
        if (partFile) {
            const sheet = await partFile.async('string');
            fixed = sheet.replace(/<legacyDrawing\b[^>]*\/>/g, tag => (dropped.some(id => tag.includes(`"${id}"`)) ? '' : tag));
            if (fixed !== sheet) zip.file(part, fixed);
        }
    }
    return changed ? zip.generateAsync({ type: 'arraybuffer' }) : null;
}

/** Hücre değerini düz metne çevirir (tarih → ISO, zengin metin/bağlantı/formül → görünen değer). */
export function cellText(v: CellValue): string {
    if (v == null) return '';
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object') {
        const o = v as unknown as Record<string, unknown>;
        if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map(r => r.text).join('');
        if ('result' in o) return cellText(o.result as CellValue);
        if (typeof o.text === 'string') return o.text;
        return '';
    }
    return String(v);
}

/** İlk satırı başlık kabul ederek satırları nesneye çevirir (boş hücre = ''; tamamen boş satır atlanır). */
export function sheetToObjects(ws: Worksheet): Record<string, string>[] {
    const out: Record<string, string>[] = [];
    let headers: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        const width = Math.max(row.cellCount, headers.length);
        const vals: string[] = [];
        for (let c = 1; c <= width; c++) vals.push(cellText(row.getCell(c).value));
        if (rowNumber === 1 || headers.length === 0) { headers = vals.map(h => h.trim()); return; }
        if (vals.every(v => v === '')) return;
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => { if (h) obj[h] = vals[i] ?? ''; });
        out.push(obj);
    });
    return out;
}

/** Satır dizisi (aoa) → sayfa. İlk satır başlık ise kalın yazılır. */
export function addAoaSheet(wb: Workbook, name: string, aoa: unknown[][], opts: { widths?: number[]; boldHeader?: boolean; autoFilter?: boolean } = {}): Worksheet {
    const ws = wb.addWorksheet(name.slice(0, 31));
    aoa.forEach(r => ws.addRow(r.map(v => (v === undefined ? null : v)) as CellValue[]));
    if (opts.boldHeader !== false && aoa.length) ws.getRow(1).font = { bold: true };
    if (opts.widths) opts.widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    if (opts.autoFilter && aoa.length && aoa[0].length) {
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(aoa.length, 1), column: aoa[0].length } };
    }
    return ws;
}

/** Nesne dizisi → sayfa (başlıklar ilk nesnenin anahtarlarıdır; boş dizide yalnız boş sayfa). */
export function addObjectSheet(wb: Workbook, name: string, rows: Record<string, unknown>[]): Worksheet {
    const headers = rows.length ? Object.keys(rows[0]) : [];
    return addAoaSheet(wb, name, headers.length ? [headers, ...rows.map(r => headers.map(h => r[h]))] : []);
}

/** Çalışma kitabını .xlsx olarak indirir (tarayıcı). */
export async function downloadWorkbook(wb: Workbook, fileName: string): Promise<void> {
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
