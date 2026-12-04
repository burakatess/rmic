import { formatDateTime, type ComparisonReportModel, type ReportChange } from './report-model';

const KIND_COLOR: Record<string, string> = { ADDED: '166534', REMOVED: '991B1B', MODIFIED: '92400E', MOVED: '1E40AF' };

export async function renderDocx(m: ComparisonReportModel): Promise<Buffer> {
    const {
        Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, HeadingLevel, AlignmentType,
        Header, Footer, PageNumber, ShadingType, BorderStyle, TableLayoutType,
    } = await import('docx');

    const FONT = 'Calibri';
    const run = (text: string, o: { bold?: boolean; color?: string; size?: number; italics?: boolean } = {}) =>
        new TextRun({ text, font: FONT, size: o.size ?? 20, bold: o.bold, color: o.color, italics: o.italics });
    /** Çok satırlı metin: her satır ayrı çalıştırma + satır sonu. */
    const multiline = (text: string, o: { size?: number; color?: string } = {}) => {
        const lines = text.split(/\r?\n/);
        return lines.map((l, i) => new TextRun({ text: l, font: FONT, size: o.size ?? 18, color: o.color, break: i > 0 ? 1 : undefined }));
    };
    const p = (children: InstanceType<typeof TextRun>[], o: { spacingAfter?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}) =>
        new Paragraph({ children, spacing: { after: o.spacingAfter ?? 80 }, alignment: o.align });
    const h = (text: string) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [run(text, { bold: true, size: 26 })], spacing: { before: 240, after: 100 } });
    // Sabit genişlik (twip): yüzde genişlik bazı görüntüleyicilerde (LibreOffice, Önizleme) sütunları çökertiyor.
    const PAGE_W = 11906 - 900 * 2;
    const tw = (pct: number) => Math.round((PAGE_W * pct) / 100);
    const cell = (children: InstanceType<typeof Paragraph>[], o: { fill?: string; width?: number } = {}) => new TableCell({
        children,
        width: { size: tw(o.width ?? 100), type: WidthType.DXA },
        shading: o.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: o.fill } : undefined,
        margins: { top: 60, bottom: 60, left: 90, right: 90 },
    });
    const kvTable = (rows: [string, string][]) => new Table({
        layout: TableLayoutType.FIXED, width: { size: PAGE_W, type: WidthType.DXA }, columnWidths: [tw(32), tw(68)],
        rows: rows.map(([k, v]) => new TableRow({
            children: [
                cell([p([run(k, { bold: true, size: 18 })], { spacingAfter: 0 })], { fill: 'F3F4F6', width: 32 }),
                cell([p(multiline(v), { spacingAfter: 0 })], { width: 68 }),
            ],
        })),
    });
    const note = (text: string, fill = 'FEF9C3') => new Table({
        layout: TableLayoutType.FIXED, width: { size: PAGE_W, type: WidthType.DXA }, columnWidths: [PAGE_W],
        rows: [new TableRow({ children: [cell([p(multiline(text), { spacingAfter: 0 })], { fill })] })],
    });
    const markPara = () => p([run(m.marking, { bold: true, color: 'B91C1C', size: 18 })], { align: AlignmentType.CENTER, spacingAfter: 0 });

    const changeBlock = (ch: ReportChange) => {
        const head = p([
            run(`#${ch.no}  `, { bold: true }),
            run(ch.kindLabel, { bold: true, color: KIND_COLOR[ch.kind] }),
            run(`  ${ch.location}`, { bold: true }),
            run(`  ·  Benzerlik ${ch.similarity}`, { color: '6B7280', size: 18 }),
            ...(ch.signals.length ? [run(`  ·  ${ch.signals.join(', ')}`, { color: '92400E', size: 18 })] : []),
        ], { spacingAfter: 40 });
        const sides = new Table({
            layout: TableLayoutType.FIXED, width: { size: PAGE_W, type: WidthType.DXA }, columnWidths: [tw(50), tw(50)],
            rows: [
                new TableRow({ tableHeader: true, children: [cell([p([run('Önce (kaynak)', { bold: true, size: 18 })], { spacingAfter: 0 })], { fill: 'F3F4F6', width: 50 }), cell([p([run('Sonra (hedef)', { bold: true, size: 18 })], { spacingAfter: 0 })], { fill: 'F3F4F6', width: 50 })] }),
                new TableRow({ children: [cell([p(ch.before == null ? [run('—', { color: '9CA3AF' })] : multiline(ch.before), { spacingAfter: 0 })], { width: 50 }), cell([p(ch.after == null ? [run('—', { color: '9CA3AF' })] : multiline(ch.after), { spacingAfter: 0 })], { width: 50 })] }),
            ],
        });
        const extra: InstanceType<typeof Paragraph>[] = [];
        if (ch.signalDetails.length) extra.push(p([run('Sinyal ayrıntısı: ', { bold: true, size: 18 }), run(ch.signalDetails.join(' · '), { size: 18 })], { spacingAfter: 20 }));
        extra.push(p([
            run('Değerlendirme: ', { bold: true, size: 18 }), run(ch.review, { size: 18 }),
            ...(ch.reviewedBy ? [run(` (${ch.reviewedBy})`, { size: 18, color: '6B7280' })] : []),
            ...(ch.reviewNote ? [run(` — ${ch.reviewNote}`, { size: 18 })] : []),
        ], { spacingAfter: 20 }));
        const out: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [head, sides, ...extra];
        if (ch.ai) {
            out.push(note([
                `AI önerisi · ${ch.ai.severity} · ${ch.ai.category}`,
                ch.ai.explanation,
                ...(ch.ai.quote ? [`Dayanak: "${ch.ai.quote}" — ${ch.ai.quoteStatus}`] : []),
            ].join('\n'), 'EEF2FF'));
        }
        out.push(new Paragraph({ children: [], spacing: { after: 120 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB', space: 4 } } }));
        return out;
    };

    const ai = m.ai;
    // Gizlilik işareti üst ve alt bilgide her sayfada yer alır (gövdede tekrar edilmez).
    const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [
        new Paragraph({ heading: HeadingLevel.HEADING_1, children: [run(m.title, { bold: true, size: 34 })], spacing: { before: 120, after: 40 } }),
        p([run(m.code, { color: '6B7280' })]),
        h('Karşılaştırma bilgileri'),
        kvTable([
            ['Kaynak (önce)', m.sourceLabel], ['Hedef (sonra)', m.targetLabel], ['Gizlilik sınıfı', m.classificationLabel], ['Yöntem', m.modeLabel],
            ['Oluşturan', m.createdBy], ['Oluşturulma', formatDateTime(m.createdAt)], ['Tamamlanma', formatDateTime(m.finishedAt)],
            ['Raporu alan', m.generatedBy], ['Rapor tarihi', formatDateTime(m.generatedAt)],
        ]),
    ];
    if (m.purgedNote) children.push(p([]), note(m.purgedNote));
    children.push(h('Özet'), kvTable(m.summaryRows));
    children.push(h('Sinyaller'), m.signalRows.length ? kvTable(m.signalRows) : p([run('Sinyal tespit edilmedi.', { color: '6B7280' })]));
    children.push(h('Yapay zekâ analizi'), note(ai.note, ai.performed ? 'EEF2FF' : 'FEF9C3'));
    if (ai.performed) {
        children.push(p([]), kvTable([
            ['Model', ai.model ?? '—'], ['Uç nokta', ai.endpoint ?? '—'],
            ['Gönderilen / gönderilmeyen değişiklik', `${ai.sentChanges} / ${ai.skippedChanges}`],
            ['Maskelenen kişisel veri', ai.masked ?? 'yok'], ['Reddedilen model çıktısı', String(ai.rejected)], ['Tamamlanma', formatDateTime(ai.finishedAt)],
            ...(ai.summary ? [['AI özeti (öneri)', ai.summary] as [string, string]] : []),
        ]));
    }
    children.push(h(`Değişiklikler (${m.totalChanges})`));
    if (m.omittedChanges) children.push(note(`Rapor sınırı nedeniyle son ${m.omittedChanges} değişiklik rapora alınmadı; tamamı uygulamada görülebilir.`), p([]));
    if (m.truncatedTexts) children.push(note(`${m.truncatedTexts} metin rapor sınırı nedeniyle kısaltıldı.`), p([]));
    if (!m.changes.length) children.push(p([run('Değişiklik yok: iki taraf içerik olarak aynı.', { color: '6B7280' })]));
    for (const ch of m.changes) children.push(...changeBlock(ch));
    children.push(p([run(m.disclaimer, { italics: true, color: '6B7280', size: 16 })]));

    const doc = new Document({
        creator: 'RMIC GRC',
        title: `${m.code} ${m.title}`,
        subject: m.marking,
        sections: [{
            properties: { page: { margin: { top: 1000, bottom: 1000, left: 900, right: 900 } } },
            headers: { default: new Header({ children: [markPara()] }) },
            footers: {
                default: new Footer({
                    children: [new Paragraph({
                        alignment: AlignmentType.CENTER,
                        children: [
                            new TextRun({ text: `${m.marking}  ·  ${m.code}  ·  Sayfa `, font: FONT, size: 16, color: '6B7280' }),
                            new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: '6B7280' }),
                            new TextRun({ text: ' / ', font: FONT, size: 16, color: '6B7280' }),
                            new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT, size: 16, color: '6B7280' }),
                        ],
                    })],
                }),
            },
            children,
        }],
    });
    return Packer.toBuffer(doc);
}
