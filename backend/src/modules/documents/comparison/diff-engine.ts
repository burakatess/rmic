/**
 * Deterministik doküman karşılaştırma motoru (yapay zekâ yok, dış bağımlılık yok).
 *
 * Girdi: iki dokümanın bölüm parçaları (metin çıkarma aşamasının `DocumentChunk` kayıtları).
 * Adımlar:
 *  1. Ardışık aynı bölüm yollu parçalar tek bölümde birleştirilir.
 *  2. Birebir aynı metinli bölümler eşlenir; göreli sırası korunanlar DEĞİŞMEDİ, sırası değişenler TAŞINDI.
 *  3. Kalanlar aynı bölüm yolu (ör. "Madde 3") ile, sonra içerik benzerliği ile eşlenir → DEĞİŞTİ
 *     (yol farklıysa "yeniden numaralandı" işareti).
 *  4. Eşlenemeyen kaynak bölümler SİLİNDİ, hedef bölümler EKLENDİ.
 *  5. Değişen bölümlerde kelime düzeyinde fark + kural tabanlı işaretler (süre, tarih, sayı, yükümlülük ifadesi).
 *
 * İşaretler sezgiseldir (düzenli ifade); kullanıcıya "kontrol edilmeli" olarak sunulur, hüküm değildir.
 */

export interface ChunkInput { seq: number; sectionPath: string | null; heading: string | null; text: string }

export interface CompareSection {
    order: number;
    path: string | null;
    heading: string | null;
    text: string;
}

export type ChangeKind = 'UNCHANGED' | 'ADDED' | 'REMOVED' | 'MODIFIED' | 'MOVED';
export type DiffOp = { op: 'eq' | 'del' | 'ins'; text: string };
export type Signal = 'DEADLINE_CHANGE' | 'DATE_CHANGE' | 'NUMBER_CHANGE' | 'OBLIGATION_CHANGE' | 'RENUMBERED';

export interface SignalDetail {
    deadlines?: { removed: string[]; added: string[] };
    dates?: { removed: string[]; added: string[] };
    numbers?: { removed: string[]; added: string[] };
    obligations?: { removed: string[]; added: string[] };
}

export interface SectionChange {
    kind: ChangeKind;
    source: CompareSection | null;
    target: CompareSection | null;
    similarity: number | null;
    ops: DiffOp[] | null;
    signals: Signal[];
    detail: SignalDetail | null;
}

export interface CompareSummary {
    unchanged: number; added: number; removed: number; modified: number; moved: number;
    sourceSections: number; targetSections: number;
    /** Hedef metnin kaynakla birebir aynı kalan kelime oranı (0–1). */
    similarity: number;
    signals: Partial<Record<Signal, number>>;
}

export interface CompareResult { changes: SectionChange[]; summary: CompareSummary }

export interface CompareLimits {
    maxSections: number;
    maxChars: number;
    /** Benzerlik eşlemesi için en fazla aday çifti (|S|×|T|); aşılırsa yalnız yol eşlemesi yapılır. */
    maxSimilarityPairs: number;
    /** Kelime farkı için en fazla LCS hücresi; aşılırsa bölüm bütün olarak silindi+eklendi gösterilir. */
    maxDiffCells: number;
}

export const DEFAULT_COMPARE_LIMITS: CompareLimits = {
    maxSections: 3000,
    maxChars: 3_000_000,
    maxSimilarityPairs: 400_000,
    maxDiffCells: 4_000_000,
};

export class CompareLimitError extends Error { }

const MODIFY_STRONG_MIN = 0.75;
const MODIFY_BY_PATH_MIN = 0.3;
const MODIFY_BY_CONTENT_MIN = 0.5;

// ---------------------------------------------------------------- bölümler

export function sectionsFromChunks(chunks: ChunkInput[]): CompareSection[] {
    const sorted = [...chunks].sort((a, b) => a.seq - b.seq);
    const out: CompareSection[] = [];
    for (const c of sorted) {
        const last = out[out.length - 1];
        if (last && last.path === c.sectionPath && last.heading === c.heading) {
            last.text = `${last.text}\n${c.text}`;
        } else {
            out.push({ order: out.length, path: c.sectionPath, heading: c.heading, text: c.text });
        }
    }
    return out;
}

// ---------------------------------------------------------------- normalleştirme ve benzerlik

export function normForMatch(s: string): string {
    return s.toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function pathKey(p: string | null): string | null {
    return p ? p.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim() : null;
}

function wordSet(s: string): Set<string> {
    const n = normForMatch(s);
    return new Set(n ? n.split(' ') : []);
}

/** Eşleme benzerliği gövde üzerinden ölçülür: "MADDE 3 -" gibi başlık öneki benzerliği şişirmesin. */
function bodySet(s: string): Set<string> {
    return wordSet(stripHead(s));
}

/** Kelime kümesi Dice katsayısı (0–1). */
export function similarity(a: string, b: string): number {
    return diceSets(wordSet(a), wordSet(b));
}

function diceSets(x: Set<string>, y: Set<string>): number {
    if (!x.size && !y.size) return 1;
    if (!x.size || !y.size) return 0;
    let inter = 0;
    const [small, big] = x.size <= y.size ? [x, y] : [y, x];
    for (const w of small) if (big.has(w)) inter++;
    return (2 * inter) / (x.size + y.size);
}

/** Artan en uzun alt dizi (indeksler) — eşleşen çiftlerden sırası korunanları bulur. */
function longestIncreasing(values: number[]): Set<number> {
    const tails: number[] = [];
    const tailIdx: number[] = [];
    const prev = new Array<number>(values.length).fill(-1);
    for (let i = 0; i < values.length; i++) {
        let lo = 0, hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (tails[mid] < values[i]) lo = mid + 1; else hi = mid;
        }
        tails[lo] = values[i];
        tailIdx[lo] = i;
        prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
    }
    const keep = new Set<number>();
    let k = tails.length ? tailIdx[tails.length - 1] : -1;
    while (k >= 0) { keep.add(k); k = prev[k]; }
    return keep;
}

// ---------------------------------------------------------------- kelime farkı

export function tokenize(s: string): string[] {
    return s.match(/\s+|[^\s]+/g) ?? [];
}

export function wordDiff(a: string, b: string, maxCells = DEFAULT_COMPARE_LIMITS.maxDiffCells): DiffOp[] {
    const x = tokenize(a);
    const y = tokenize(b);
    // Ortak baş/son atılır (çoğu değişiklik küçüktür; LCS tablosu küçülür).
    let start = 0;
    while (start < x.length && start < y.length && x[start] === y[start]) start++;
    let endX = x.length, endY = y.length;
    while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) { endX--; endY--; }
    const ops: DiffOp[] = [];
    const push = (op: DiffOp['op'], t: string) => {
        if (!t) return;
        const last = ops[ops.length - 1];
        if (last && last.op === op) last.text += t; else ops.push({ op, text: t });
    };
    push('eq', x.slice(0, start).join(''));
    const mx = x.slice(start, endX), my = y.slice(start, endY);
    const n = mx.length, m = my.length;
    if (n * m > maxCells) {
        push('del', mx.join(''));
        push('ins', my.join(''));
    } else if (n && m) {
        const w = m + 1;
        const table = new Uint32Array((n + 1) * w);
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                table[i * w + j] = mx[i] === my[j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
            }
        }
        let i = 0, j = 0;
        while (i < n && j < m) {
            if (mx[i] === my[j]) { push('eq', mx[i]); i++; j++; }
            else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) { push('del', mx[i]); i++; }
            else { push('ins', my[j]); j++; }
        }
        while (i < n) push('del', mx[i++]);
        while (j < m) push('ins', my[j++]);
    } else {
        push('del', mx.join(''));
        push('ins', my.join(''));
    }
    push('eq', x.slice(endX).join(''));
    return ops;
}

// ---------------------------------------------------------------- kural tabanlı işaretler

/** JS `\b` Türkçe harflerde (ç, ğ, ı, ö, ş, ü) çalışmaz; Unicode harf/rakam sınırı kullanılır. */
const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
const rx = (body: string) => new RegExp(body, 'giu');

const MONTHS = 'ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık';
const DATE_RE = rx(`${B}\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}${E}|${B}\\d{1,2}\\s+(?:${MONTHS})\\s+\\d{4}${E}`);
const NUM_WORDS = 'on beş|bir|iki|üç|dört|beş|altı|yedi|sekiz|dokuz|on|yirmi|otuz|kırk|elli|altmış|doksan|yüz';
const DEADLINE_RE = rx(`${B}(?:\\d+|${NUM_WORDS})\\s*(?:iş\\s+günü|takvim\\s+günü|gün|hafta|ay|yıl|saat|dakika)\\p{L}*`);
const NUMBER_RE = rx(`%\\s*\\d+(?:[.,]\\d+)?|${B}\\d+(?:[.,]\\d+)*(?:\\s*%)?`);
/** Başlık önekleri (ör. "MADDE 3 -", "3.2") sayı değişikliği sayılmaz. */
const HEAD_PREFIX_RE = /^(?:madde\s+\d+[a-z]?\s*[-–—:.]?\s*|\d{1,3}(?:\.\d{1,3}){1,4}[.)]?\s+|\d{1,3}[.)]\s+)/iu;

/** Yükümlülük / yasak / izin ifadeleri (Türkçe kip ekleri ve kalıp sözcükler). */
const OBLIGATION_PATTERNS: Array<{ tag: string; re: RegExp }> = [
    { tag: 'zorunlu', re: rx(`${B}zorunlu(?:dur|luğu|luk)?${E}`) },
    { tag: 'yükümlü', re: rx(`${B}yükümlü(?:dür|lüğü|lük)?${E}`) },
    { tag: 'gerekir', re: rx(`${B}gerek(?:ir|mektedir|lidir|li)${E}`) },
    { tag: 'şarttır', re: rx(`${B}şart(?:tır)?${E}`) },
    { tag: 'yasaktır', re: rx(`${B}yasak(?:tır)?${E}`) },
    { tag: '-malı/-meli', re: rx(`${B}\\p{L}+m[ae]l[ıi](?:d[ıi]r)?${E}`) },
    { tag: '-amaz/-emez', re: rx(`${B}\\p{L}+[ae]m[ae]z(?:l[ae]r)?${E}`) },
    { tag: '-abilir/-ebilir', re: rx(`${B}\\p{L}+[ae]bilir(?:l[ae]r)?${E}`) },
];

function matches(re: RegExp, s: string): string[] {
    return (s.match(re) ?? []).map(m => m.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim());
}

function multisetDiff(a: string[], b: string[]): { removed: string[]; added: string[] } {
    const count = new Map<string, number>();
    for (const v of a) count.set(v, (count.get(v) ?? 0) + 1);
    const added: string[] = [];
    for (const v of b) {
        const c = count.get(v) ?? 0;
        if (c > 0) count.set(v, c - 1); else added.push(v);
    }
    const removed: string[] = [];
    for (const [v, c] of count) for (let i = 0; i < c; i++) removed.push(v);
    return { removed, added };
}

function stripHead(s: string): string {
    const [first, ...rest] = s.split('\n');
    return [first.replace(HEAD_PREFIX_RE, ''), ...rest].join('\n');
}

function obligationTerms(s: string): string[] {
    const out: string[] = [];
    for (const p of OBLIGATION_PATTERNS) {
        for (const m of matches(p.re, s)) out.push(`${p.tag}: ${m}`);
    }
    return out;
}

export function detectSignals(sourceText: string, targetText: string): { signals: Signal[]; detail: SignalDetail | null } {
    const a = stripHead(sourceText), b = stripHead(targetText);
    const detail: SignalDetail = {};
    const signals: Signal[] = [];

    const dl = multisetDiff(matches(DEADLINE_RE, a), matches(DEADLINE_RE, b));
    if (dl.removed.length || dl.added.length) { signals.push('DEADLINE_CHANGE'); detail.deadlines = dl; }

    const dt = multisetDiff(matches(DATE_RE, a), matches(DATE_RE, b));
    if (dt.removed.length || dt.added.length) { signals.push('DATE_CHANGE'); detail.dates = dt; }

    // Süre ve tarih içindeki sayılar ayrıca "sayı değişikliği" sayılmaz.
    const scrub = (s: string) => s.replace(DEADLINE_RE, ' ').replace(DATE_RE, ' ');
    const nm = multisetDiff(matches(NUMBER_RE, scrub(a)), matches(NUMBER_RE, scrub(b)));
    if (nm.removed.length || nm.added.length) { signals.push('NUMBER_CHANGE'); detail.numbers = nm; }

    const ob = multisetDiff(obligationTerms(a), obligationTerms(b));
    if (ob.removed.length || ob.added.length) { signals.push('OBLIGATION_CHANGE'); detail.obligations = ob; }

    return { signals, detail: signals.length ? detail : null };
}

// ---------------------------------------------------------------- ana karşılaştırma

export function compareSections(source: CompareSection[], target: CompareSection[], limits: CompareLimits = DEFAULT_COMPARE_LIMITS): CompareResult {
    const totalChars = (xs: CompareSection[]) => xs.reduce((n, s) => n + s.text.length, 0);
    if (source.length > limits.maxSections || target.length > limits.maxSections) throw new CompareLimitError(`Bölüm sayısı sınırı aşıldı (en fazla ${limits.maxSections})`);
    if (totalChars(source) > limits.maxChars || totalChars(target) > limits.maxChars) throw new CompareLimitError('Doküman metni karşılaştırma boyut sınırını aşıyor');

    const pairOfSource = new Map<number, { t: number; kind: ChangeKind; sim: number | null; renumbered: boolean }>();
    const usedTarget = new Set<number>();

    // 1) birebir aynı metin
    const byNorm = new Map<string, number[]>();
    target.forEach((t, i) => {
        const k = normForMatch(t.text);
        const list = byNorm.get(k);
        if (list) list.push(i); else byNorm.set(k, [i]);
    });
    const exact: Array<{ s: number; t: number }> = [];
    source.forEach((s, i) => {
        const list = byNorm.get(normForMatch(s.text));
        const t = list?.find(x => !usedTarget.has(x));
        if (t !== undefined) { usedTarget.add(t); exact.push({ s: i, t }); }
    });
    const inOrder = longestIncreasing(exact.map(p => p.t));
    exact.forEach((p, idx) => pairOfSource.set(p.s, { t: p.t, kind: inOrder.has(idx) ? 'UNCHANGED' : 'MOVED', sim: 1, renumbered: false }));

    const freeS = () => source.map((_, i) => i).filter(i => !pairOfSource.has(i));
    const freeT = () => target.map((_, i) => i).filter(i => !usedTarget.has(i));
    const bodies = { s: new Map<number, Set<string>>(), t: new Map<number, Set<string>>() };
    const bs = (i: number) => bodies.s.get(i) ?? (bodies.s.set(i, bodySet(source[i].text)), bodies.s.get(i)!);
    const bt = (i: number) => bodies.t.get(i) ?? (bodies.t.set(i, bodySet(target[i].text)), bodies.t.get(i)!);
    const pair = (s: number, t: number, sim: number) => {
        usedTarget.add(t);
        const ps = pathKey(source[s].path), pt = pathKey(target[t].path);
        pairOfSource.set(s, { t, kind: 'MODIFIED', sim, renumbered: !!ps && !!pt && ps !== pt });
    };
    /** Serbest çiftler arasında eşik üstü en benzerleri açgözlü eşler (aday sayısı sınırlı). */
    const matchByContent = (min: number) => {
        const S = freeS(), T = freeT();
        if (!S.length || !T.length || S.length * T.length > limits.maxSimilarityPairs) return;
        const cands: Array<{ s: number; t: number; sim: number }> = [];
        for (const s of S) for (const t of T) {
            const sim = diceSets(bs(s), bt(t));
            if (sim >= min) cands.push({ s, t, sim });
        }
        cands.sort((x, y) => y.sim - x.sim || x.s - y.s || x.t - y.t);
        for (const c of cands) if (!pairOfSource.has(c.s) && !usedTarget.has(c.t)) pair(c.s, c.t, c.sim);
    };

    // 2) gövdesi neredeyse aynı bölümler (yeniden numaralandırma, küçük düzeltme)
    matchByContent(MODIFY_STRONG_MIN);

    // 3) aynı bölüm yolu (ör. "Madde 3" içeriği değişmiş)
    const freeTargetByPath = new Map<string, number[]>();
    for (const i of freeT()) {
        const k = pathKey(target[i].path);
        if (!k) continue;
        const list = freeTargetByPath.get(k);
        if (list) list.push(i); else freeTargetByPath.set(k, [i]);
    }
    for (const i of freeS()) {
        const k = pathKey(source[i].path);
        if (!k) continue;
        let best = -1, bestSim = -1;
        for (const t of freeTargetByPath.get(k) ?? []) {
            if (usedTarget.has(t)) continue;
            const sim = diceSets(bs(i), bt(t));
            if (sim > bestSim) { best = t; bestSim = sim; }
        }
        if (best >= 0 && bestSim >= MODIFY_BY_PATH_MIN) pair(i, best, bestSim);
    }

    // 3b) kalanlar içerik benzerliğiyle (başlığı da değişmiş bölümler)
    matchByContent(MODIFY_BY_CONTENT_MIN);

    // 4) sonuç — hedef okuma sırasında; silinenler kaynaktaki öncülünün arkasına yerleşir
    const rows: Array<{ key: number; change: SectionChange }> = [];
    let lastTargetPos = -1;
    source.forEach((s, i) => {
        const p = pairOfSource.get(i);
        if (!p) {
            rows.push({ key: lastTargetPos + 0.5 + i / 1e6, change: { kind: 'REMOVED', source: s, target: null, similarity: null, ops: null, signals: [], detail: null } });
            return;
        }
        if (p.kind !== 'MOVED') lastTargetPos = p.t;
        const t = target[p.t];
        if (p.kind === 'MODIFIED') {
            const sig = detectSignals(s.text, t.text);
            const signals = p.renumbered ? ['RENUMBERED' as Signal, ...sig.signals] : sig.signals;
            rows.push({ key: p.t, change: { kind: 'MODIFIED', source: s, target: t, similarity: round(p.sim ?? 0), ops: wordDiff(s.text, t.text, limits.maxDiffCells), signals, detail: sig.detail } });
        } else {
            rows.push({ key: p.t, change: { kind: p.kind, source: s, target: t, similarity: 1, ops: null, signals: [], detail: null } });
        }
    });
    target.forEach((t, i) => {
        if (!usedTarget.has(i)) rows.push({ key: i, change: { kind: 'ADDED', source: null, target: t, similarity: null, ops: null, signals: [], detail: null } });
    });
    rows.sort((a, b) => a.key - b.key);
    const changes = rows.map(r => r.change);

    // 5) özet
    const count = (k: ChangeKind) => changes.filter(c => c.kind === k).length;
    const signals: Partial<Record<Signal, number>> = {};
    for (const c of changes) for (const s of c.signals) signals[s] = (signals[s] ?? 0) + 1;
    const words = (s: string) => (normForMatch(s).match(/\S+/g) ?? []).length;
    let targetWords = 0, keptWords = 0;
    for (const c of changes) {
        if (!c.target) continue;
        const w = words(c.target.text);
        targetWords += w;
        if (c.kind === 'UNCHANGED' || c.kind === 'MOVED') keptWords += w;
        else if (c.kind === 'MODIFIED' && c.ops) keptWords += c.ops.filter(o => o.op === 'eq').reduce((n, o) => n + words(o.text), 0);
    }
    return {
        changes,
        summary: {
            unchanged: count('UNCHANGED'), added: count('ADDED'), removed: count('REMOVED'), modified: count('MODIFIED'), moved: count('MOVED'),
            sourceSections: source.length, targetSections: target.length,
            similarity: targetWords ? round(keptWords / targetWords) : (source.length ? 0 : 1),
            signals,
        },
    };
}

function round(n: number) {
    return Math.round(n * 1000) / 1000;
}
