import { allowedClassifications, canUseClassification, documentEditWhere, documentViewWhere } from './document-access';
import { coerceSettings, DEFAULT_DOC_SETTINGS } from './doc-settings.service';

describe('Doküman erişim kuralları', () => {
    it('sınıf tavanı izinden türetilir', () => {
        expect(allowedClassifications(['document:view'])).toEqual(['PUBLIC', 'INTERNAL']);
        expect(allowedClassifications(['document:classified:confidential'])).toEqual(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL']);
        expect(allowedClassifications(['document:*'])).toEqual(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'SECRET']);
        expect(allowedClassifications(['*'])).toContain('SECRET');
        expect(canUseClassification(['document:view'], 'SECRET')).toBe(false);
    });

    it('kurum geneli kapsam: yalnız sınıf ve silinmemiş filtresi', () => {
        expect(documentViewWhere({ userId: 'u', permissions: ['scope:org', 'document:view'], directorateIds: [] }))
            .toEqual({ deletedAt: null, classification: { in: ['PUBLIC', 'INTERNAL'] } });
    });

    it('kapsamlı kullanıcı: sahip/oluşturan/erişim/yayımlanmış açık + direktörlük', () => {
        const w = documentViewWhere({ userId: 'u1', permissions: ['document:view'], directorateIds: ['d1'] }) as any;
        const or = w.AND[1].OR;
        expect(or).toEqual(expect.arrayContaining([
            { ownerId: 'u1' }, { createdById: 'u1' }, { access: { some: { userId: 'u1' } } },
            { status: 'PUBLISHED', classification: { in: ['PUBLIC', 'INTERNAL'] } },
            { directorateId: { in: ['d1'] } }, { access: { some: { directorateId: { in: ['d1'] } } } },
        ]));
        // direktörlüğü yoksa direktörlük koşulları eklenmez
        const w2 = documentViewWhere({ userId: 'u1', permissions: ['document:view'], directorateIds: [] }) as any;
        expect(w2.AND[1].OR).toHaveLength(4);
    });

    it('düzenleme: direktörlük üyeliği tek başına yetmez; canEdit erişimi gerekir', () => {
        const w = documentEditWhere({ userId: 'u1', permissions: ['document:edit'], directorateIds: ['d1'] }) as any;
        const or = w.AND[1].OR;
        expect(or).not.toContainEqual({ directorateId: { in: ['d1'] } });
        expect(or).toContainEqual({ access: { some: { directorateId: { in: ['d1'] }, canEdit: true } } });
    });

    it('ayarlar: bozuk/aralık dışı değer varsayılana düşer', () => {
        expect(coerceSettings([])).toEqual(DEFAULT_DOC_SETTINGS);
        const s = coerceSettings([
            { key: 'maxFileMb', value: 500 }, { key: 'tempRetentionHours', value: 48 }, { key: 'chunkMaxChars', value: 'x' },
            { key: 'aiExternalClassifications', value: ['PUBLIC', 'HACK'] }, { key: 'bilinmeyen', value: 1 },
        ]);
        expect(s).toEqual({ ...DEFAULT_DOC_SETTINGS, tempRetentionHours: 48, aiExternalClassifications: ['PUBLIC'] });
    });
});
