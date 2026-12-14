/** @jest-environment node */

import { POST } from '@/app/api/local-login/route';

function loginRequest(account: string, origin = 'http://localhost:3000', host = 'localhost:3000') {
    return new Request('http://localhost:3000/api/local-login', {
        method: 'POST',
        headers: { host, origin, 'sec-fetch-site': 'same-origin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ account }),
    });
}

describe('Yerel hızlı giriş', () => {
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = {
            ...originalEnv,
            LOCAL_SHORTCUT_AUTH_URL: 'http://backend:3001/api/auth/login',
            LOCAL_SHORTCUT_PASSWORD: 'unit-test-password',
        };
    });

    afterEach(() => {
        process.env = originalEnv;
        jest.restoreAllMocks();
    });

    it('yerel olmayan adresi, farklı origin’i ve yapılandırılmamış hesabı reddeder', async () => {
        const upstream = jest.spyOn(global, 'fetch');
        expect((await POST(loginRequest('admin', 'https://grc.example.com', 'grc.example.com'))).status).toBe(403);
        expect((await POST(loginRequest('admin', 'https://other.example.com'))).status).toBe(403);
        expect((await POST(loginRequest('unknown'))).status).toBe(400);
        expect(upstream).not.toHaveBeenCalled();
    });

    it('yerel hesabı mevcut kimlik doğrulamasına iletir ve yalnız oturum bilgilerini döndürür', async () => {
        const upstream = jest.spyOn(global, 'fetch').mockResolvedValue(
            Response.json({ accessToken: 'access', refreshToken: 'refresh', user: { id: 'user' } }),
        );
        const response = await POST(loginRequest('admin'));
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(await response.json()).toEqual({ accessToken: 'access', refreshToken: 'refresh' });
        expect(upstream).toHaveBeenCalledWith('http://backend:3001/api/auth/login', expect.objectContaining({
            body: JSON.stringify({ email: 'burak@rmic.com', password: 'unit-test-password' }),
        }));
    });

    it('doğrulama yığınında (PORT=3002) yalnız loopback arka uca iletir; başka adres veya port reddedilir', async () => {
        process.env.PORT = '3002';
        process.env.LOCAL_SHORTCUT_AUTH_URL = 'http://localhost:3005/api/auth/login';
        const upstream = jest.spyOn(global, 'fetch').mockResolvedValue(Response.json({ accessToken: 'a', refreshToken: 'r' }));
        expect((await POST(loginRequest('manager', 'http://localhost:3000', 'localhost:3000'))).status).toBe(403);
        expect((await POST(loginRequest('manager', 'http://localhost:3002', 'localhost:3002'))).status).toBe(200);
        expect(upstream).toHaveBeenCalledWith('http://localhost:3005/api/auth/login', expect.anything());

        upstream.mockClear();
        process.env.LOCAL_SHORTCUT_AUTH_URL = 'https://grc.example.com/api/auth/login';
        expect((await POST(loginRequest('manager', 'http://localhost:3002', 'localhost:3002'))).status).toBe(404);
        expect(upstream).not.toHaveBeenCalled();
    });
});
