import { shouldShowLoginShortcuts } from '@/lib/login-shortcuts';

describe('Hızlı hesap seçimi', () => {
    it('üretim derlemesinde açık ayarla yalnız yerel adreste görünür', () => {
        const settings = { nodeEnv: 'production', configuredValue: 'true' };
        expect(shouldShowLoginShortcuts({ ...settings, hostname: 'localhost' })).toBe(true);
        expect(shouldShowLoginShortcuts({ ...settings, hostname: '127.0.0.1' })).toBe(true);
        expect(shouldShowLoginShortcuts({ ...settings, hostname: 'grc.example.com' })).toBe(false);
        expect(shouldShowLoginShortcuts(settings)).toBe(false);
    });

    it('geliştirmede yerel adreste varsayılan açıktır ve kapatma ayarına uyar', () => {
        const settings = { nodeEnv: 'development', hostname: 'localhost' };
        expect(shouldShowLoginShortcuts(settings)).toBe(true);
        expect(shouldShowLoginShortcuts({ ...settings, configuredValue: 'false' })).toBe(false);
        expect(shouldShowLoginShortcuts({ ...settings, nodeEnv: 'production' })).toBe(false);
    });
});
