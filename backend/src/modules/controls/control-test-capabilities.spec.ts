import { controlTestCapabilities } from './control-test-capabilities';

describe('controlTestCapabilities — test sayfası yetenekleri servis kurallarını yansıtır', () => {
    const auditor = { id: 'maker', role: 'AUDITOR', permissions: ['control:view', 'control:test'] };
    const rcm = { id: 'checker', role: 'RISK_CONTROL_MANAGER', permissions: ['control:*'] };
    const otherRcm = { id: 'rcm2', role: 'RISK_CONTROL_MANAGER', permissions: ['control:*'] };
    const admin = { id: 'adm', role: 'SYSTEM_ADMIN', permissions: ['*'] };
    const pending = { status: 'TAMAMLANDI', assigneeId: 'maker', secondControllerId: 'checker' };

    it('onay bekleyen testte yalnız atanmış ikinci kontrolcü (veya admin) onaylar/geri gönderir', () => {
        expect(controlTestCapabilities(pending, auditor)).toMatchObject({ canApprove: false, canReturn: false, canEditContent: false });
        expect(controlTestCapabilities(pending, rcm)).toMatchObject({ canApprove: true, canReturn: true });
        expect(controlTestCapabilities(pending, otherRcm)).toMatchObject({ canApprove: false, canReturn: false });
        expect(controlTestCapabilities(pending, admin)).toMatchObject({ canApprove: true, canReturn: true });
    });

    it('testi yapan kendi onayını veremez (admin dahil)', () => {
        expect(controlTestCapabilities({ ...pending, assigneeId: 'adm', secondControllerId: null }, admin).canApprove).toBe(false);
    });

    it('ikinci kontrolcü testi yürütemez; yürütme izni olmayan başlatamaz', () => {
        const open = { status: 'DEVAM_EDIYOR', assigneeId: 'maker', secondControllerId: 'checker' };
        expect(controlTestCapabilities(open, rcm)).toMatchObject({ canEditContent: false, canComplete: false });
        expect(controlTestCapabilities(open, auditor)).toMatchObject({ canEditContent: true, canComplete: true });
        expect(controlTestCapabilities({ status: 'BEKLIYOR' }, { id: 'v', role: 'VIEWER', permissions: ['control:view'] }).canStart).toBe(false);
    });

    it('yalnız atanmış kontrolcü yürütür; başka denetçi veya yönetici atanmamış görevi yürütemez', () => {
        const waiting = { status: 'BEKLIYOR', assigneeId: 'maker', secondControllerId: 'checker' };
        const otherAuditor = { id: 'aud2', role: 'AUDITOR', permissions: ['control:test'] };
        expect(controlTestCapabilities(waiting, auditor).canStart).toBe(true);
        expect(controlTestCapabilities(waiting, otherAuditor)).toMatchObject({ canStart: false, canEditContent: false });
        expect(controlTestCapabilities({ ...waiting, status: 'DEVAM_EDIYOR' }, otherRcm)).toMatchObject({ canEditContent: false, canComplete: false });
        // Atanmamış (plansız) test: yürütme izni olan başlatabilir ve kontrolcü olur.
        expect(controlTestCapabilities({ status: 'BEKLIYOR', assigneeId: null, secondControllerId: 'checker' }, otherAuditor).canStart).toBe(true);
    });
});
