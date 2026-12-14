interface LoginShortcutVisibility {
    nodeEnv?: string;
    configuredValue?: string;
    hostname?: string;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export const LOGIN_SHORTCUTS = {
    admin: { email: 'burak@rmic.com', label: 'Sistem Yöneticisi', description: 'Tüm yetkiler' },
    manager: { email: 'mgr1@rmic.com', label: 'Risk ve İK Yöneticisi', description: 'Planlama, onay, bulgu ve aksiyon yönetimi' },
} as const;

export type LoginShortcut = keyof typeof LOGIN_SHORTCUTS;

export function shouldShowLoginShortcuts({
    nodeEnv,
    configuredValue,
    hostname,
}: LoginShortcutVisibility): boolean {
    if (!hostname || !LOOPBACK_HOSTS.has(hostname.toLowerCase())) return false;
    if (configuredValue === 'false') return false;
    return configuredValue === 'true' || nodeEnv === 'development';
}
