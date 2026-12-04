/**
 * Karşılaştırma raporu — biçimden bağımsız rapor modeli (Aşama 5).
 * Tüm biçimler (HTML/DOCX/XLSX/PDF) bu modelden üretilir; böylece içerik, gizlilik işareti,
 * AI açıklamaları ve sınırlar her biçimde aynıdır. Saf fonksiyon: DB/IO yok, birim testlidir.
 */

export type ReportFormat = 'html' | 'docx' | 'xlsx' | 'pdf';
export const REPORT_FORMATS: readonly ReportFormat[] = ['html', 'docx', 'xlsx', 'pdf'];

export const REPORT_MIME: Record<ReportFormat, string> = {
    html: 'text/html; charset=utf-8',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pdf: 'application/pdf',
};

export const REPORT_LIMITS = {
    /** Rapora girecek en fazla değişiklik (değişmeyen bölümler hariç). Fazlası sayıyla belirtilir. */
    maxChanges: 1500,
    /** Değişiklik başına taraf metni üst sınırı (karakter). */
    maxTextChars: 6000,
};

const CLASSIFICATION_LABEL: Record<string, string> = { PUBLIC: 'Halka Açık', INTERNAL: 'Kurum İçi', CONFIDENTIAL: 'Gizli', SECRET: 'Çok Gizli' };
const KIND_LABEL: Record<string, string> = { UNCHANGED: 'Değişmedi', ADDED: 'Eklendi', REMOVED: 'Silindi', MODIFIED: 'Değişti', MOVED: 'Yeri değişti' };
const SIGNAL_LABEL: Record<string, string> = {
    DEADLINE_CHANGE: 'Süre değişikliği', DATE_CHANGE: 'Tarih değişikliği', NUMBER_CHANGE: 'Oran/tutar değişikliği',
    OBLIGATION_CHANGE: 'Yükümlülük ifadesi değişikliği', RENUMBERED: 'Yeniden numaralandı',
};
const DETAIL_LABEL: Record<string, string> = { deadlines: 'Süre', dates: 'Tarih', numbers: 'Oran/tutar', obligations: 'Yükümlülük' };
const REVIEW_LABEL: Record<string, string> = { OPEN: 'Değerlendirilmedi', CONFIRMED: 'Önemli', DISMISSED: 'Önemsiz' };
const AI_SEVERITY_LABEL: Record<string, string> = { HIGH: 'Yüksek önem', MEDIUM: 'Orta önem', LOW: 'Düşük önem' };
const AI_CATEGORY_LABEL: Record<string, string> = {
    OBLIGATION: 'Yükümlülük', DEADLINE: 'Süre', SCOPE: 'Kapsam', RESPONSIBILITY: 'Sorumluluk', THRESHOLD: 'Eşik/limit',
    DEFINITION: 'Tanım', PROCESS: 'Süreç', EDITORIAL: 'Biçim/ifade', OTHER: 'Diğer',
};
const PII_LABEL: Record<string, string> = { TCKN: 'TCKN', IBAN: 'IBAN', KART: 'kart no', EPOSTA: 'e-posta', TELEFON: 'telefon' };
const MODE_LABEL: Record<string, string> = { DETERMINISTIC: 'Deterministik', HYBRID: 'Hibrit (deterministik + AI önerisi)' };

// ---------- girdi (DB'den okunan ham veri) ----------

export interface RawPerson { firstName: string; lastName: string }

export interface RawChange {
    seq: number;
    kind: string;
    sourcePath: string | null; sourceHeading: string | null; sourceText: string | null;
    targetPath: string | null; targetHeading: string | null; targetText: string | null;
    similarity: number | null;
    signals: string[];
    signalDetail: unknown;
    review: string;
    reviewNote: string | null;
    reviewedAt: Date | null;
    reviewedBy: RawPerson | null;
    aiSeverity: string | null; aiCategory: string | null; aiExplanation: string | null; aiQuote: string | null; aiQuoteVerified: boolean | null;
}

export interface RawAiRun {
    status: string;
    model: string | null;
    external: boolean;
    sentChanges: number;
    skippedChanges: number;
    maskedCounts: unknown;
    rejected: number;
    summary: string | null;
    error: string | null;
    createdAt: Date;
    finishedAt: Date | null;
}

export interface RawComparison {
    code: string;
    mode: string;
    status: string;
    sourceLabel: string;
    targetLabel: string;
    classification: string;
    summary: unknown;
    contentPurgedAt: Date | null;
    createdAt: Date;
    finishedAt: Date | null;
    createdBy: RawPerson | null;
}

// ---------- çıktı modeli ----------

export interface ReportAiNote {
    severity: string;
    category: string;
    explanation: string;
    quote: string | null;
    quoteStatus: string | null;
}

export interface ReportChange {
    seq: number;
    /** Ekranda görünen sıra numarası (seq + 1). */
    no: number;
    kind: string;
    kindLabel: string;
    location: string;
    sourcePath: string;
    targetPath: string;
    before: string | null;
    after: string | null;
    similarity: string;
    signals: string[];
    signalDetails: string[];
    review: string;
    reviewNote: string | null;
    reviewedBy: string | null;
    ai: ReportAiNote | null;
}

export interface ReportAi {
    performed: boolean;
    /** performed=false iken neden; true iken kısa açıklama. */
    note: string;
    model: string | null;
    endpoint: string | null;
    sentChanges: number;
    skippedChanges: number;
    masked: string | null;
    rejected: number;
    summary: string | null;
    finishedAt: Date | null;
}

export interface ComparisonReportModel {
    title: string;
    code: string;
    classification: string;
    classificationLabel: string;
    /** Her sayfada / sayfa başı ve sonunda gösterilen gizlilik işareti. */
    marking: string;
    sourceLabel: string;
    targetLabel: string;
    modeLabel: string;
    createdBy: string;
    createdAt: Date;
    finishedAt: Date | null;
    generatedBy: string;
    generatedAt: Date;
    summaryRows: [string, string][];
    signalRows: [string, string][];
    purgedNote: string | null;
    ai: ReportAi;
    changes: ReportChange[];
    totalChanges: number;
    omittedChanges: number;
    truncatedTexts: number;
    disclaimer: string;
}

const personName = (p: RawPerson | null | undefined) => (p ? `${p.firstName} ${p.lastName}`.trim() : '—');

export function formatDateTime(d: Date | null | undefined): string {
    if (!d) return '—';
    // Sunucu saat diliminden bağımsız, Türkiye saati (UTC+3, yaz saati yok).
    const t = new Date(d.getTime() + 3 * 3600_000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(t.getUTCDate())}.${p(t.getUTCMonth() + 1)}.${t.getUTCFullYear()} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
}

export function reportFileName(code: string, format: ReportFormat): string {
    const safe = code.replace(/[^A-Za-z0-9-]/g, '_');
    return `${safe}-karsilastirma-raporu.${format}`;
}

function clip(text: string | null, max: number, counter: { n: number }): string | null {
    if (text == null) return null;
    if (text.length <= max) return text;
    counter.n++;
    return `${text.slice(0, max)} …[kısaltıldı: ${text.length - max} karakter raporda yer almıyor]`;
}

function detailLines(detail: unknown): string[] {
    if (!detail || typeof detail !== 'object') return [];
    const out: string[] = [];
    for (const [key, v] of Object.entries(detail as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') continue;
        const { removed, added } = v as { removed?: unknown; added?: unknown };
        const r = Array.isArray(removed) ? removed.map(String) : [];
        const a = Array.isArray(added) ? added.map(String) : [];
        if (!r.length && !a.length) continue;
        out.push(`${DETAIL_LABEL[key] ?? key}: ${r.length ? r.join(', ') : '—'} → ${a.length ? a.join(', ') : '—'}`);
    }
    return out;
}

function maskedText(counts: unknown): string | null {
    if (!counts || typeof counts !== 'object') return null;
    const parts = Object.entries(counts as Record<string, unknown>)
        .filter(([, n]) => typeof n === 'number' && n > 0)
        .map(([k, n]) => `${n} ${PII_LABEL[k] ?? k}`);
    return parts.length ? parts.join(', ') : null;
}

function aiSection(c: RawComparison, runs: RawAiRun[]): ReportAi {
    const empty = { model: null, endpoint: null, sentChanges: 0, skippedChanges: 0, masked: null, rejected: 0, summary: null, finishedAt: null };
    const done = runs.filter(r => r.status === 'DONE').sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (done) {
        return {
            performed: true,
            note: 'AI açıklamaları öneridir; karar ve değerlendirme kullanıcıya aittir. Deterministik karşılaştırma sonuçları AI tarafından değiştirilmez.',
            model: done.model,
            endpoint: done.external ? 'Harici model (kişisel veriler kural tabanlı maskelenerek gönderildi)' : 'Kurum içi model',
            sentChanges: done.sentChanges,
            skippedChanges: done.skippedChanges,
            masked: maskedText(done.maskedCounts),
            rejected: done.rejected,
            summary: done.summary,
            finishedAt: done.finishedAt,
        };
    }
    let note: string;
    if (c.classification === 'CONFIDENTIAL' || c.classification === 'SECRET') {
        note = `AI analizi yapılmadı: "${CLASSIFICATION_LABEL[c.classification]}" sınıfındaki içerik hiçbir yapay zekâ modeline gönderilmez; rapor yalnız deterministik karşılaştırmayı içerir.`;
    } else {
        const last = [...runs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
        if (last?.status === 'FAILED') note = `AI analizi tamamlanamadı: ${last.error ?? 'bilinmeyen hata'}. Rapor yalnız deterministik karşılaştırmayı içerir.`;
        else if (last) note = 'AI analizi henüz tamamlanmadı (sırada veya çalışıyor). Rapor yalnız deterministik karşılaştırmayı içerir.';
        else note = 'AI analizi yapılmadı: bu karşılaştırma için AI analizi başlatılmadı. Rapor yalnız deterministik karşılaştırmayı içerir.';
    }
    return { performed: false, note, ...empty };
}

export function buildReportModel(input: {
    comparison: RawComparison;
    changes: RawChange[];
    aiRuns: RawAiRun[];
    generatedBy: RawPerson | null;
    generatedAt: Date;
    limits?: Partial<typeof REPORT_LIMITS>;
}): ComparisonReportModel {
    const lim = { ...REPORT_LIMITS, ...(input.limits ?? {}) };
    const c = input.comparison;
    const s = (c.summary && typeof c.summary === 'object' ? c.summary : {}) as Record<string, unknown>;
    const num = (k: string) => (typeof s[k] === 'number' ? (s[k]) : 0);
    const classificationLabel = CLASSIFICATION_LABEL[c.classification] ?? c.classification;
    const ai = aiSection(c, input.aiRuns);

    const relevant = input.changes.filter(ch => ch.kind !== 'UNCHANGED').sort((a, b) => a.seq - b.seq);
    const shown = relevant.slice(0, lim.maxChanges);
    const truncated = { n: 0 };
    const changes: ReportChange[] = shown.map(ch => {
        const sourcePath = ch.sourcePath ?? '';
        const targetPath = ch.targetPath ?? '';
        const location = ch.kind === 'MOVED' && sourcePath && targetPath && sourcePath !== targetPath
            ? `${sourcePath} → ${targetPath}`
            : targetPath || sourcePath || `Bölüm ${ch.seq + 1}`;
        const hasAi = ai.performed && !!ch.aiSeverity && !!ch.aiExplanation;
        return {
            seq: ch.seq,
            no: ch.seq + 1,
            kind: ch.kind,
            kindLabel: KIND_LABEL[ch.kind] ?? ch.kind,
            location,
            sourcePath,
            targetPath,
            before: clip(ch.kind === 'ADDED' ? null : ch.sourceText, lim.maxTextChars, truncated),
            after: clip(ch.kind === 'REMOVED' ? null : ch.targetText, lim.maxTextChars, truncated),
            similarity: ch.similarity == null ? '—' : `%${Math.round(ch.similarity * 100)}`,
            signals: ch.signals.map(x => SIGNAL_LABEL[x] ?? x),
            signalDetails: detailLines(ch.signalDetail),
            review: REVIEW_LABEL[ch.review] ?? ch.review,
            reviewNote: ch.reviewNote,
            reviewedBy: ch.reviewedBy ? `${personName(ch.reviewedBy)} · ${formatDateTime(ch.reviewedAt)}` : null,
            ai: hasAi ? {
                severity: AI_SEVERITY_LABEL[ch.aiSeverity!] ?? ch.aiSeverity!,
                category: AI_CATEGORY_LABEL[ch.aiCategory ?? 'OTHER'] ?? 'Diğer',
                explanation: ch.aiExplanation!,
                quote: ch.aiQuote,
                quoteStatus: ch.aiQuote ? (ch.aiQuoteVerified ? 'Alıntı metinde bulundu' : 'Uyarı: alıntı metinde bulunamadı') : null,
            } : null,
        };
    });

    const signals = (s.signals && typeof s.signals === 'object' ? s.signals : {}) as Record<string, unknown>;
    const signalRows: [string, string][] = Object.entries(signals)
        .filter(([, n]) => typeof n === 'number' && n > 0)
        .map(([k, n]) => [SIGNAL_LABEL[k] ?? k, String(n)]);

    const reviewed = relevant.filter(ch => ch.review !== 'OPEN').length;
    const summaryRows: [string, string][] = [
        ['Değişen bölüm', String(num('modified'))],
        ['Eklenen bölüm', String(num('added'))],
        ['Silinen bölüm', String(num('removed'))],
        ['Yeri değişen bölüm', String(num('moved'))],
        ['Değişmeyen bölüm', String(num('unchanged'))],
        ['Kaynak / hedef bölüm sayısı', `${num('sourceSections')} / ${num('targetSections')}`],
        ['Metin benzerliği', typeof s.similarity === 'number' ? `%${Math.round((s.similarity) * 100)}` : '—'],
        ['Değerlendirilen değişiklik', `${reviewed} / ${relevant.length}`],
    ];

    return {
        title: 'Doküman Karşılaştırma Raporu',
        code: c.code,
        classification: c.classification,
        classificationLabel,
        marking: `GİZLİLİK SINIFI: ${classificationLabel.toLocaleUpperCase('tr-TR')}`,
        sourceLabel: c.sourceLabel,
        targetLabel: c.targetLabel,
        modeLabel: MODE_LABEL[c.mode] ?? c.mode,
        createdBy: personName(c.createdBy),
        createdAt: c.createdAt,
        finishedAt: c.finishedAt,
        generatedBy: personName(input.generatedBy),
        generatedAt: input.generatedAt,
        summaryRows,
        signalRows,
        purgedNote: c.contentPurgedAt
            ? `Geçici dosyanın saklama süresi dolduğu için bölüm metinleri ${formatDateTime(c.contentPurgedAt)} tarihinde silindi; raporda yalnız yapı, özet ve değerlendirmeler yer alır.`
            : null,
        ai,
        changes,
        totalChanges: relevant.length,
        omittedChanges: relevant.length - shown.length,
        truncatedTexts: truncated.n,
        disclaimer: 'Bu rapor sistem tarafından otomatik üretilmiştir. Deterministik karşılaştırma metin farklarını gösterir; hukuki/uyum yorumu içermez. AI açıklamaları yalnız öneridir.',
    };
}

/** Elektronik tablo formül enjeksiyonu: = + - @ sekme ve satır başı ile başlayan hücreler metin olarak kalır. */
export function sanitizeCell(v: string): string {
    return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}
