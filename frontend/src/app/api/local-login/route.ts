import { LOGIN_SHORTCUTS } from '@/lib/login-shortcuts';

const NO_CACHE = { 'Cache-Control': 'no-store' };
const DOCKER_AUTH_URL = 'http://backend:3001/api/auth/login';

/** Yalnız bu sunucunun kendi portundaki yerel adresler (Docker: 3000, doğrulama yığını: PORT). */
function isLocalHost(host: string): boolean {
    const port = process.env.PORT || '3000';
    return ['localhost', '127.0.0.1', '[::1]'].some(name => host === `${name}:${port}`);
}

/** Kimlik doğrulama adresi: Docker iç ağındaki arka uç ya da bu bilgisayardaki (loopback) arka uç. */
function isAllowedAuthUrl(value: string | undefined): value is string {
    if (!value) return false;
    if (value === DOCKER_AUTH_URL) return true;
    try {
        const url = new URL(value);
        return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
            && url.pathname === '/api/auth/login' && !url.search && !url.username && !url.password;
    } catch { return false; }
}

export async function POST(request: Request) {
    const host = request.headers.get('host');
    if (!host || !isLocalHost(host) || request.headers.get('origin') !== `http://${host}`
        || request.headers.get('sec-fetch-site') !== 'same-origin') {
        return Response.json({ message: 'Hızlı giriş yalnızca bu bilgisayarda kullanılabilir.' }, { status: 403, headers: NO_CACHE });
    }

    const authUrl = process.env.LOCAL_SHORTCUT_AUTH_URL;
    const password = process.env.LOCAL_SHORTCUT_PASSWORD;
    if (!isAllowedAuthUrl(authUrl) || !password) {
        return Response.json({ message: 'Hızlı giriş bu kurulumda etkin değil.' }, { status: 404, headers: NO_CACHE });
    }

    const body = await request.json().catch(() => null);
    const account = body?.account === 'admin' ? LOGIN_SHORTCUTS.admin : body?.account === 'manager' ? LOGIN_SHORTCUTS.manager : null;
    if (!account) return Response.json({ message: 'Geçersiz hesap seçimi.' }, { status: 400, headers: NO_CACHE });

    try {
        const response = await fetch(authUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: account.email, password }),
            cache: 'no-store',
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) {
            const status = response.status === 429 ? 429 : response.status >= 500 ? 502 : 401;
            const message = status === 429 ? 'Çok fazla giriş denemesi. Biraz sonra tekrar deneyin.' : 'Hızlı giriş tamamlanamadı.';
            return Response.json({ message }, { status, headers: NO_CACHE });
        }
        const { accessToken, refreshToken } = await response.json();
        if (typeof accessToken !== 'string' || typeof refreshToken !== 'string') {
            return Response.json({ message: 'Oturum başlatılamadı.' }, { status: 502, headers: NO_CACHE });
        }
        return Response.json({ accessToken, refreshToken }, { headers: NO_CACHE });
    } catch {
        return Response.json({ message: 'Giriş servisine ulaşılamadı.' }, { status: 502, headers: NO_CACHE });
    }
}
