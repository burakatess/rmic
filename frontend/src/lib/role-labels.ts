/** Yerleşik rollerin görünen adları — ekranlarda ham rol kodu (RISK_CONTROL_MANAGER vb.) gösterilmez. */
export const ROLE_LABELS: Record<string, string> = {
    SYSTEM_ADMIN: 'Sistem Yöneticisi',
    RISK_CONTROL_MANAGER: 'Risk ve İK Yöneticisi',
    AUDITOR: 'Denetçi',
    AUDITEE: 'Denetlenen Birim',
    RISK_ANALYST: 'Risk Analisti',
    IKS_MANAGER: 'İKS Yöneticisi',
    IKS_EMPLOYEE: 'İKS Çalışanı',
    VIEWER: 'Görüntüleyici',
};

/** Oturumdaki kullanıcının rol adı: özel rolde kendi etiketi, yerleşikte Türkçe adı. */
export function roleDisplayName(role?: { name?: string | null; label?: string | null } | null): string {
    if (!role) return '—';
    return role.label || (role.name ? ROLE_LABELS[role.name] ?? role.name : '—');
}
