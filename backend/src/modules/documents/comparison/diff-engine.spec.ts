import {
    compareSections, detectSignals, sectionsFromChunks, similarity, wordDiff, CompareLimitError, DEFAULT_COMPARE_LIMITS,
    type CompareSection,
} from './diff-engine';

const sec = (path: string | null, text: string, order = 0): CompareSection => ({ order, path, heading: path, text });
const doc = (...items: Array<[string | null, string]>) => items.map(([p, t], i) => sec(p, t, i));
const kinds = (r: ReturnType<typeof compareSections>) => r.changes.map(c => `${c.kind}:${c.target?.path ?? c.source?.path}`);

describe('diff-engine — bölümler', () => {
    it('ardışık aynı yollu parçaları birleştirir, sırayı seq ile kurar', () => {
        const s = sectionsFromChunks([
            { seq: 2, sectionPath: 'Madde 2', heading: 'MADDE 2', text: 'b' },
            { seq: 0, sectionPath: 'Madde 1', heading: 'MADDE 1', text: 'a1' },
            { seq: 1, sectionPath: 'Madde 1', heading: 'MADDE 1', text: 'a2' },
        ]);
        expect(s.map(x => [x.path, x.text])).toEqual([['Madde 1', 'a1\na2'], ['Madde 2', 'b']]);
        expect(s.map(x => x.order)).toEqual([0, 1]);
    });
});

describe('diff-engine — eşleme', () => {
    const base = doc(
        ['Madde 1', 'MADDE 1 - Amaç Bu prosedürün amacı erişim yönetimidir.'],
        ['Madde 2', 'MADDE 2 - Kapsam Tüm çalışanlar kapsamdadır.'],
        ['Madde 3', 'MADDE 3 - Gözden geçirme Ayrıcalıklı hesaplar üç ayda bir gözden geçirilir.'],
    );

    it('aynı doküman: hepsi değişmedi, benzerlik 1', () => {
        const r = compareSections(base, base.map(s => ({ ...s })));
        expect(kinds(r)).toEqual(['UNCHANGED:Madde 1', 'UNCHANGED:Madde 2', 'UNCHANGED:Madde 3']);
        expect(r.summary).toMatchObject({ unchanged: 3, added: 0, removed: 0, modified: 0, moved: 0, similarity: 1 });
    });

    it('eklenen, silinen ve değişen bölümü ayırır; silinen kaynaktaki yerinde gösterilir', () => {
        const target = doc(
            ['Madde 1', 'MADDE 1 - Amaç Bu prosedürün amacı erişim yönetimidir.'],
            ['Madde 3', 'MADDE 3 - Gözden geçirme Ayrıcalıklı hesaplar ayda bir gözden geçirilir.'],
            ['Madde 4', 'MADDE 4 - Yürürlük Bu prosedür yayımı tarihinde yürürlüğe girer.'],
        );
        const r = compareSections(base, target);
        expect(kinds(r)).toEqual(['UNCHANGED:Madde 1', 'REMOVED:Madde 2', 'MODIFIED:Madde 3', 'ADDED:Madde 4']);
        const mod = r.changes[2];
        expect(mod.ops?.some(o => o.op === 'del' && o.text.includes('üç'))).toBe(true);
        expect(mod.ops?.filter(o => o.op !== 'del').map(o => o.text).join('')).toBe(target[1].text);
        expect(mod.ops?.filter(o => o.op !== 'ins').map(o => o.text).join('')).toBe(base[2].text);
        expect(r.summary.similarity).toBeGreaterThan(0.4);
        expect(r.summary.similarity).toBeLessThan(1);
    });

    it('sırası değişen aynı metin TAŞINDI olarak işaretlenir', () => {
        const target = [base[2], base[0], base[1]].map((s, i) => ({ ...s, order: i }));
        const r = compareSections(base, target);
        expect(r.summary).toMatchObject({ unchanged: 2, moved: 1, added: 0, removed: 0 });
        expect(r.changes.find(c => c.kind === 'MOVED')?.target?.path).toBe('Madde 3');
    });

    it('yeniden numaralandırılan madde içerikten eşlenir ve işaretlenir', () => {
        const target = doc(
            ['Madde 1', 'MADDE 1 - Amaç Bu prosedürün amacı erişim yönetimidir.'],
            ['Madde 2', 'MADDE 2 - Tanımlar Bu prosedürde geçen terimler aşağıdadır.'],
            ['Madde 3', 'MADDE 3 - Kapsam Tüm çalışanlar kapsamdadır.'],
            ['Madde 4', 'MADDE 4 - Gözden geçirme Ayrıcalıklı hesaplar üç ayda bir gözden geçirilir.'],
        );
        const r = compareSections(base, target);
        const renum = r.changes.filter(c => c.signals.includes('RENUMBERED'));
        expect(renum.map(c => `${c.source?.path}→${c.target?.path}`)).toEqual(['Madde 2→Madde 3', 'Madde 3→Madde 4']);
        expect(r.changes.find(c => c.kind === 'ADDED')?.target?.path).toBe('Madde 2');
        expect(r.summary.removed).toBe(0);
    });

    it('benzerliği düşük aynı yollu bölüm değişti değil silindi+eklendi sayılır', () => {
        const target = doc(['Madde 1', 'Tamamen farklı bir konu: bütçe planlaması ve satın alma süreçleri.']);
        const r = compareSections([base[0]], target);
        expect(r.summary).toMatchObject({ added: 1, removed: 1, modified: 0 });
    });

    it('boş kaynakla tüm bölümler eklendi', () => {
        const r = compareSections([], base);
        expect(r.summary).toMatchObject({ added: 3, similarity: 0 });
    });

    it('sınırlar aşılırsa okunur hata', () => {
        expect(() => compareSections(base, base, { ...DEFAULT_COMPARE_LIMITS, maxSections: 2 })).toThrow(CompareLimitError);
        expect(() => compareSections(base, base, { ...DEFAULT_COMPARE_LIMITS, maxChars: 10 })).toThrow(/boyut sınırını/);
    });
});

describe('diff-engine — kelime farkı', () => {
    it('ortak baş/son korunur, yalnız değişen kelime işaretlenir', () => {
        expect(wordDiff('a b c d', 'a b x d')).toEqual([{ op: 'eq', text: 'a b ' }, { op: 'del', text: 'c' }, { op: 'ins', text: 'x' }, { op: 'eq', text: ' d' }]);
    });
    it('hücre sınırı aşılırsa bütün olarak silindi+eklendi', () => {
        const ops = wordDiff('a b c d e', 'v w x y z', 4);
        expect(ops.map(o => o.op)).toEqual(['del', 'ins']);
    });
    it('benzerlik Türkçe büyük/küçük harf ve noktalamadan bağımsız', () => {
        expect(similarity('İŞLEM ONAYI.', 'işlem onayı')).toBe(1);
    });
});

describe('diff-engine — kural tabanlı işaretler', () => {
    it('süre değişikliği (sayı ve yazıyla) DEADLINE_CHANGE; sayı değişikliği sayılmaz', () => {
        const r = detectSignals('Talep 30 gün içinde yanıtlanır.', 'Talep 15 iş günü içinde yanıtlanır.');
        expect(r.signals).toEqual(['DEADLINE_CHANGE']);
        expect(r.detail?.deadlines).toEqual({ removed: ['30 gün'], added: ['15 iş günü'] });
        expect(detectSignals('üç ayda bir', 'altı ayda bir').signals).toEqual(['DEADLINE_CHANGE']);
    });
    it('tarih değişikliği', () => {
        const r = detectSignals('31.12.2025 tarihine kadar', '30 Haziran 2026 tarihine kadar');
        expect(r.signals).toContain('DATE_CHANGE');
        expect(r.signals).not.toContain('NUMBER_CHANGE');
    });
    it('oran/tutar değişikliği NUMBER_CHANGE; başlık numarası sayılmaz', () => {
        expect(detectSignals('MADDE 3 - Eşik %5 olarak uygulanır.', 'MADDE 4 - Eşik %10 olarak uygulanır.').signals).toEqual(['NUMBER_CHANGE']);
        expect(detectSignals('MADDE 3 - Metin aynı.', 'MADDE 4 - Metin aynı.').signals).toEqual([]);
    });
    it('yükümlülük ifadesi değişikliği (zorunludur → yapılabilir) Türkçe harflerle yakalanır', () => {
        const r = detectSignals('Yedekleme günlük yapılmalıdır ve şifreleme zorunludur.', 'Yedekleme günlük yapılabilir.');
        expect(r.signals).toEqual(['OBLIGATION_CHANGE']);
        expect(r.detail?.obligations?.removed).toEqual(expect.arrayContaining(['zorunlu: zorunludur', '-malı/-meli: yapılmalıdır']));
        expect(r.detail?.obligations?.added).toEqual(['-abilir/-ebilir: yapılabilir']);
        expect(detectSignals('Kişi yükümlüdür.', 'Kişi yükümlü değildir.').detail?.obligations?.removed).toEqual(['yükümlü: yükümlüdür']);
    });
    it('değişiklik yoksa işaret yok', () => {
        expect(detectSignals('Aynı metin 5 gün.', 'Aynı metin 5 gün.')).toEqual({ signals: [], detail: null });
    });
});
