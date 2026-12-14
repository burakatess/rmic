import { LOGIN_SHORTCUTS } from '@/lib/login-shortcuts';

const LOCAL_HOSTS = new Set(['localhost:3000', '127.0.0.1:3000', '[::1]:3000']);
const NO_CACHE = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
    const host = request.headers.get('host');
    if (!host || !LOCAL_HOSTS.has(host) || request.headers.get('origin') !== `http://${host}`
        || request.headers.get('sec-fetch-site') !== 'same-origin') {
        return Response.json({ message: 'Hızlı giriş yalnızca bu bilgisayarda kullanılabilir.' }, { status: 403, headers: NO_CACHE });
    }

    const authUrl = process.env.LOCAL_SHORTCUT_AUTH_URL;
    const password = process.env.LOCAL_SHORTCUT_PASSWORD;
    if (authUrl !== 'http://backend:3001/api/auth/login' || !password) {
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
