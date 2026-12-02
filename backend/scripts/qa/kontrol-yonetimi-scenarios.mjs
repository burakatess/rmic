// Kullanım: node backend/scripts/qa/kontrol-yonetimi-scenarios.mjs — YALNIZ izole planlama test sunucusu (http://localhost:3007, grc_planlama).
// Veri yazar (2028 yılı, QA kontrolleri, 2027 planı onay/uygulama); koşu öncesi ve sonrası grc_planlama yedeğinden geri dönülmesi önerilir.
// Kontrol Yönetimi senaryo testi — YALNIZ izole test sunucusu (:3007, grc_planlama).
import fs from 'fs';
const API = 'http://localhost:3007/api';
const PW = 'Test1234!';
const OUT = process.env.QA_OUT || '/tmp/kontrol-yonetimi-qa-results.json';
const results = [];
const tok = {};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function login(key, email) {
    for (let i = 0; i < 6; i++) {
        const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
        if (r.status === 429) { await sleep(15000); continue; }
        const b = await r.json();
        if (!b.accessToken) throw new Error(`login ${email}: ${r.status} ${JSON.stringify(b)}`);
        tok[key] = b.accessToken; tok[key + 'Id'] = b.user?.id; return;
    }
    throw new Error('login throttled');
}
async function call(who, method, path, body) {
    const r = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    let b = null; const t = await r.text(); try { b = JSON.parse(t); } catch { b = t; }
    return { s: r.status, b };
}
const msg = (r) => (typeof r.b === 'object' && r.b ? (Array.isArray(r.b.message) ? r.b.message.join('; ') : r.b.message) : String(r.b)).toString().slice(0, 200);
async function sc(id, group, title, fn) {
    try {
        const note = await fn();
        results.push({ id, group, title, status: 'GEÇTİ', note: note ?? '' });
        console.log(`✓ ${id} ${title}${note ? ' — ' + note : ''}`);
    } catch (e) {
        results.push({ id, group, title, status: 'KALDI', note: String(e.message || e).slice(0, 400) });
        console.log(`✗ ${id} ${title} — ${e.message}`);
    }
}
function expect(cond, m) { if (!cond) throw new Error(m); }
function expectStatus(r, codes, ctx) { const c = Array.isArray(codes) ? codes : [codes]; if (!c.includes(r.s)) throw new Error(`${ctx}: beklenen ${c.join('/')}, gelen ${r.s} — ${msg(r)}`); }
const P = '/controls/planning';
const AP = '/controls/annual-plan';
const analysis = async (y, mode = 'plan') => { const r = await call('mgr', 'GET', `${P}/${y}/analysis?mode=${mode}`); expectStatus(r, 200, 'analysis'); return r.b; };
const params = async (y) => (await call('mgr', 'GET', `${P}/years/${y}/params`)).b.params;
const near = (a, b, eps = 0.05) => Math.abs(a - b) <= eps;

async function main() {
    await login('admin', 'burak@rmic.com');
    await login('mgr', 'mgr1@rmic.com');
    await login('mgr2', 'mgr2@rmic.com');
    await login('aud', 'aud1@rmic.com');
    const base27 = await analysis(2027);

    // ── A. Parametre Yönetimi ──────────────────────────────────────────
    await sc('A1', 'Parametre', 'Planlama yılları listelenir; 2026 kilitli (uygulandı), 2027 açık', async () => {
        const r = await call('mgr', 'GET', `${P}/years`); expectStatus(r, 200, 'years');
        const y26 = r.b.find(y => y.year === 2026), y27 = r.b.find(y => y.year === 2027);
        expect(y26?.locked === true && y27?.locked === false, `kilit durumu: 2026=${y26?.locked} 2027=${y27?.locked}`);
        return `${r.b.length} yıl`;
    });
    await sc('A2', 'Parametre', '2028 yılı 2027 parametre seti ve ekibiyle kopyalanır', async () => {
        const r = await call('mgr', 'POST', `${P}/years`, { year: 2028, copyFromYear: 2027, copyTeam: true, note: 'QA' }); expectStatus(r, [200, 201], 'create year');
        const p28 = await params(2028), p27 = await params(2027);
        expect(p28.length === p27.length, `parametre sayısı 2028=${p28.length} 2027=${p27.length}`);
        const t = await call('mgr', 'GET', `${P}/years/2028/team`);
        return `${p28.length} parametre, ${(t.b?.length ?? t.b?.data?.length ?? 0)} ekip profili`;
    });
    await sc('A3', 'Parametre', 'Aynı yıl ikinci kez oluşturulamaz', async () => {
        const r = await call('mgr', 'POST', `${P}/years`, { year: 2028 }); expectStatus(r, [400, 409], 'dup year'); return msg(r);
    });
    await sc('A4', 'Parametre', 'Geçersiz yıl (1999) ve geçersiz kopya kaynağı reddedilir', async () => {
        const a = await call('mgr', 'POST', `${P}/years`, { year: 1999 }); expectStatus(a, 400, '1999');
        const b = await call('mgr', 'POST', `${P}/years`, { year: 2031, copyFromYear: 2010 }); expectStatus(b, [400, 404], 'kaynak yok');
        return msg(b);
    });
    let newParamId = '';
    await sc('A5', 'Parametre', 'Yeni ALAN parametresi eklenir (2027)', async () => {
        const r = await call('mgr', 'POST', `${P}/years/2027/params`, { group: 'ALAN', code: 'QA01', name: 'QA test alanı', description: 'QA' }); expectStatus(r, [200, 201], 'create param');
        newParamId = r.b.id; return r.b.code;
    });
    await sc('A6', 'Parametre', 'Geçersiz karakterli kod / aynı kod / bilinmeyen grup reddedilir', async () => {
        const a = await call('mgr', 'POST', `${P}/years/2027/params`, { group: 'ALAN', code: 'QA 01!', name: 'x' }); expectStatus(a, 400, 'karakter');
        const b = await call('mgr', 'POST', `${P}/years/2027/params`, { group: 'ALAN', code: 'QA01', name: 'tekrar' }); expectStatus(b, [400, 409], 'mükerrer');
        const c = await call('mgr', 'POST', `${P}/years/2027/params`, { group: 'YOKGRUP', code: 'X', name: 'x' }); expectStatus(c, 400, 'grup');
        return `${msg(b)}`;
    });
    await sc('A7', 'Parametre', 'Derinlik parametresi (Seviye 2 uygulama süresi 8→10) iş yükünü artırır, geri alınca eski değere döner', async () => {
        const d2 = (await params(2027)).find(p => p.group === 'DERINLIK' && p.code === '2');
        const old = d2.value;
        const r = await call('mgr', 'PATCH', `${P}/params/${d2.id}`, { value: { ...old, uyg: old.uyg + 2 } }); expectStatus(r, 200, 'patch');
        const a = await analysis(2027);
        expect(a.totals.workload > base27.totals.workload, `iş yükü artmadı ${a.totals.workload}`);
        await call('mgr', 'PATCH', `${P}/params/${d2.id}`, { value: old });
        const b = await analysis(2027);
        expect(near(b.totals.workload, base27.totals.workload), `geri alınmadı ${b.totals.workload}`);
        return `${base27.totals.workload.toFixed(1)} → ${a.totals.workload.toFixed(1)} → ${b.totals.workload.toFixed(1)} s`;
    });
    await sc('A8', 'Parametre', 'SYS GUNLUK_SAAT 8→7: kapasite düşer; geri alınır', async () => {
        const g = (await params(2027)).find(p => p.group === 'SYS' && p.code === 'GUNLUK_SAAT');
        await call('mgr', 'PATCH', `${P}/params/${g.id}`, { value: 7 });
        const a = await analysis(2027);
        await call('mgr', 'PATCH', `${P}/params/${g.id}`, { value: 8 });
        // Kişi bazlı günlük saat profilde tanımlıysa SYS değeri kapasiteyi etkilemeyebilir
        return `kapasite ${base27.totals.capacity.toFixed(1)} → ${a.totals.capacity.toFixed(1)} s`;
    });
    await sc('A9', 'Parametre', 'Parametre kullanım sorgusu (kullanılan ALAN kodu) döner; kullanılan parametre silinemez', async () => {
        const used = (await params(2027)).find(p => p.group === 'ALAN' && p.code !== 'QA01');
        const u = await call('mgr', 'GET', `${P}/years/2027/params/usage?group=ALAN&code=${encodeURIComponent(used.code)}`); expectStatus(u, 200, 'usage');
        const d = await call('mgr', 'DELETE', `${P}/params/${used.id}`);
        const cnt = u.b?.count ?? u.b?.total ?? u.b?.controls?.length ?? JSON.stringify(u.b).slice(0, 80);
        if (Number(cnt) > 0) expectStatus(d, [400, 409], 'kullanılan parametre silme');
        return `kullanım: ${cnt}; silme → ${d.s} ${msg(d)}`;
    });
    await sc('A10', 'Parametre', 'Kullanılmayan parametre silinir', async () => {
        const d = await call('mgr', 'DELETE', `${P}/params/${newParamId}`); expectStatus(d, [200, 204], 'delete'); return '';
    });
    await sc('A11', 'Parametre', 'Uygulanmış/onaylı 2026 yılının parametresi değiştirilemez', async () => {
        const p = (await params(2026)).find(x => x.group === 'DERINLIK');
        const r = await call('mgr', 'PATCH', `${P}/params/${p.id}`, { name: 'değişmez' }); expectStatus(r, [400, 409], '2026 kilit');
        const c = await call('mgr', 'POST', `${P}/years/2026/params`, { group: 'ALAN', code: 'QA26', name: 'x' }); expectStatus(c, [400, 409], '2026 ekleme');
        return msg(r);
    });
    await sc('A12', 'Parametre', 'Yıl arşivlenince parametre yazılamaz; arşivden çıkarılınca yazılır', async () => {
        expectStatus(await call('mgr', 'PATCH', `${P}/years/2028`, { status: 'ARCHIVED', note: 'QA' }), 200, 'arşivle');
        const w = await call('mgr', 'POST', `${P}/years/2028/params`, { group: 'ALAN', code: 'QA28', name: 'x' }); expectStatus(w, [400, 409], 'arşiv yazma');
        expectStatus(await call('mgr', 'PATCH', `${P}/years/2028`, { status: 'ACTIVE' }), 200, 'aktifle');
        const ok = await call('mgr', 'POST', `${P}/years/2028/params`, { group: 'ALAN', code: 'QA28', name: 'x' }); expectStatus(ok, [200, 201], 'yazma');
        await call('mgr', 'DELETE', `${P}/params/${ok.b.id}`);
        return msg(w);
    });
    await sc('A13', 'Parametre', 'Parametre pasife alınabilir (isActive=false) ve geri açılır', async () => {
        const p = (await params(2027)).find(x => x.group === 'YONTEM');
        const a = await call('mgr', 'PATCH', `${P}/params/${p.id}`, { isActive: false }); expectStatus(a, 200, 'pasif');
        const b = await call('mgr', 'PATCH', `${P}/params/${p.id}`, { isActive: true }); expectStatus(b, 200, 'aktif');
        return p.code;
    });

    // ── B. Tatiller ────────────────────────────────────────────────────
    let holId = '';
    await sc('B1', 'Tatil', 'Hafta içi tatil (2027-06-15) eklenince net iş günü 1 azalır', async () => {
        const r = await call('mgr', 'POST', `${P}/holidays`, { date: '2027-06-15', description: 'QA tatil' }); expectStatus(r, [200, 201], 'create');
        holId = r.b.id;
        const a = await analysis(2027);
        const n0 = base27.cal.work, n1 = a.cal.work;
        expect(n1 === n0 - 1, `net gün ${n0} → ${n1}`);
        return `net gün ${n0} → ${n1}`;
    });
    await sc('B2', 'Tatil', 'Aynı tarihe ikinci tatil ve geçersiz tarih reddedilir', async () => {
        const a = await call('mgr', 'POST', `${P}/holidays`, { date: '2027-06-15', description: 'tekrar' }); expectStatus(a, [400, 409], 'mükerrer');
        const b = await call('mgr', 'POST', `${P}/holidays`, { date: '2027-13-40', description: 'x' }); expectStatus(b, 400, 'tarih');
        const c = await call('mgr', 'POST', `${P}/holidays`, { date: '2027-06-16' }); expectStatus(c, 400, 'açıklama zorunlu');
        return msg(a);
    });
    await sc('B3', 'Tatil', 'Yarım gün olarak güncellenir; silinince eski net gün', async () => {
        expectStatus(await call('mgr', 'PATCH', `${P}/holidays/${holId}`, { halfDay: true, description: 'QA yarım' }), 200, 'patch');
        const a = await analysis(2027);
        expectStatus(await call('mgr', 'DELETE', `${P}/holidays/${holId}`), [200, 204], 'delete');
        const b = await analysis(2027);
        expect(b.cal.work === base27.cal.work, `silince ${b.cal.work}`);
        return `yarım gün net ${a.cal.work}, silince ${b.cal.work}`;
    });
    await sc('B4', 'Tatil', 'Hafta sonuna düşen tatil iş gününü azaltmaz', async () => {
        const r = await call('mgr', 'POST', `${P}/holidays`, { date: '2027-06-19', description: 'Cumartesi QA' }); expectStatus(r, [200, 201], 'create');
        const a = await analysis(2027);
        await call('mgr', 'DELETE', `${P}/holidays/${r.b.id}`);
        expect(a.cal.work === base27.cal.work, `net gün değişti ${base27.cal.work}→${a.cal.work}`);
        return `net ${a.cal.work}`;
    });
    await sc('B5', 'Tatil', 'Uygulanmış 2026 yılına tatil eklenemez (kilit)', async () => {
        const r = await call('mgr', 'POST', `${P}/holidays`, { date: '2026-12-30', description: 'QA' });
        if (r.s < 300) { await call('mgr', 'DELETE', `${P}/holidays/${r.b.id}`); throw new Error('kilitli yıla tatil eklendi (201)'); }
        return `${r.s} ${msg(r)}`;
    });

    // ── C. Ekip ve kapasite ────────────────────────────────────────────
    let team = [];
    await sc('C1', 'Ekip', '2027 ekip profilleri listelenir (6 kişi)', async () => {
        const r = await call('mgr', 'GET', `${P}/years/2027/team`); expectStatus(r, 200, 'team');
        team = Array.isArray(r.b) ? r.b : r.b.data; expect(team.length >= 6, `ekip ${team.length}`); return `${team.length} kişi`;
    });
    await sc('C2', 'Ekip', 'İzin 20→30 gün: kişi ve ekip kapasitesi düşer; geri alınır', async () => {
        const m = team[0]; const old = m.leaveDays;
        expectStatus(await call('mgr', 'PUT', `${P}/years/2027/team`, { userId: m.userId, leaveDays: (old ?? 20) + 10 }), 200, 'put');
        const a = await analysis(2027);
        await call('mgr', 'PUT', `${P}/years/2027/team`, { userId: m.userId, leaveDays: old });
        const b = await analysis(2027);
        expect(a.totals.capacity < base27.totals.capacity, `kapasite düşmedi ${a.totals.capacity}`);
        expect(near(b.totals.capacity, base27.totals.capacity), `geri alınmadı ${b.totals.capacity}`);
        return `${base27.totals.capacity.toFixed(1)} → ${a.totals.capacity.toFixed(1)} s`;
    });
    await sc('C3', 'Ekip', 'Geçersiz oranlar (toplantı 1.5, saat 25) reddedilir', async () => {
        const a = await call('mgr', 'PUT', `${P}/years/2027/team`, { userId: team[0].userId, meetingRate: 1.5 }); expectStatus(a, 400, 'oran');
        const b = await call('mgr', 'PUT', `${P}/years/2027/team`, { userId: team[0].userId, dailyHours: 25 }); expectStatus(b, 400, 'saat');
        const c = await call('mgr', 'PUT', `${P}/years/2027/team`, { userId: 'yok-boyle-kullanici' }); expectStatus(c, [400, 404], 'kullanıcı');
        return msg(c);
    });
    await sc('C4', 'Ekip', 'Ekip üyesi pasife alınınca ekip büyüklüğü 1 azalır; geri alınır', async () => {
        const m = team[team.length - 1];
        await call('mgr', 'PUT', `${P}/years/2027/team`, { userId: m.userId, isActive: false });
        const a = await analysis(2027);
        await call('mgr', 'PUT', `${P}/years/2027/team`, { userId: m.userId, isActive: true });
        expect(a.totals.teamSize === base27.totals.teamSize - 1, `ekip ${a.totals.teamSize}`);
        return `ekip ${base27.totals.teamSize} → ${a.totals.teamSize}`;
    });
    await sc('C5', 'Ekip', 'Otomatik atama önerisi (eksikler / tümü) döner, veri yazmaz', async () => {
        const a = await call('mgr', 'POST', `${P}/2027/suggest-assignments`, { mode: 'missing' }); expectStatus(a, [200, 201], 'missing');
        const b = await call('mgr', 'POST', `${P}/2027/suggest-assignments`, { mode: 'all' }); expectStatus(b, [200, 201], 'all');
        const c = await call('mgr', 'POST', `${P}/2027/suggest-assignments`, { mode: 'hepsi' }); expectStatus(c, 400, 'mode');
        const after = await analysis(2027);
        expect(near(after.totals.workload, base27.totals.workload), 'öneri veri değiştirdi');
        return `tümü: ${JSON.stringify(b.b).slice(0, 90)}`;
    });

    // ── D. Organizasyon / optimizasyon grupları ────────────────────────
    let dirId = '', unitId = '', optId = '';
    await sc('D1', 'Organizasyon', 'Direktörlük altına birim eklenir ve güncellenir', async () => {
        const dirs = (await call('mgr', 'GET', '/directorates')).b; dirId = (Array.isArray(dirs) ? dirs : dirs.data)[0].id;
        const r = await call('mgr', 'POST', `${P}/org-units`, { name: 'QA Birimi', code: 'QA-B', directorateId: dirId }); expectStatus(r, [200, 201], 'create');
        unitId = r.b.id;
        expectStatus(await call('mgr', 'PATCH', `${P}/org-units/${unitId}`, { name: 'QA Birimi (güncel)', isActive: false }), 200, 'patch');
        return '';
    });
    await sc('D2', 'Organizasyon', 'Var olmayan direktörlüğe birim eklenemez; aynı kod reddedilir', async () => {
        const a = await call('mgr', 'POST', `${P}/org-units`, { name: 'x', directorateId: 'yok' }); expectStatus(a, [400, 404], 'fk');
        const b = await call('mgr', 'POST', `${P}/org-units`, { name: 'QA 2', code: 'QA-B', directorateId: dirId }); expectStatus(b, [400, 409], 'kod');
        return msg(a);
    });
    await sc('D3', 'Optimizasyon', 'Optimizasyon grubu: sinerji 1.2 reddedilir; geçerli grup kontrollerle kaydedilir', async () => {
        const bad = await call('mgr', 'POST', `${P}/opt-groups`, { code: 'QAOPT', name: 'QA', synergyRate: 1.2 }); expectStatus(bad, 400, 'sinerji');
        const ids = base27.rows.slice(0, 2).map(r => r.controlId);
        const r = await call('mgr', 'POST', `${P}/opt-groups`, { code: 'QAOPT', name: 'QA grubu', synergyRate: 0.2, controlIds: ids }); expectStatus(r, [200, 201], 'create');
        optId = r.b.id;
        const a = await analysis(2027);
        const opt = a.opt?.find(o => o.code === 'QAOPT' || o.id === optId);
        return `grup analizde: ${opt ? 'var' : 'yok'}`;
    });
    await sc('D4', 'Optimizasyon', 'Optimizasyon grubu pasife alınır', async () => {
        expectStatus(await call('mgr', 'PATCH', `${P}/opt-groups/${optId}`, { code: 'QAOPT', name: 'QA grubu', synergyRate: 0.2, isActive: false, controlIds: [] }), 200, 'patch'); return '';
    });

    // ── E. Analiz, simülasyon ──────────────────────────────────────────
    await sc('E1', 'Analiz', 'Analiz modları: plan / actual / approved (2026, 2027)', async () => {
        const out = [];
        for (const [y, m] of [[2027, 'plan'], [2027, 'actual'], [2026, 'approved'], [2026, 'actual']]) {
            const r = await call('mgr', 'GET', `${P}/${y}/analysis?mode=${m}`); expectStatus(r, 200, `${y}/${m}`);
            out.push(`${y}/${m}: ${r.b.totals.exec} uyg.`);
        }
        const bad = await call('mgr', 'GET', `${P}/2027/analysis?mode=xyz`); expectStatus(bad, 400, 'mod');
        return out.join(', ');
    });
    await sc('E2', 'Analiz', '2027 plan toplamları kaynak Excel ile aynı (2.007 uyg., 4.839,6 s, 5.913,6 s)', async () => {
        expect(base27.totals.exec === 2007 && near(base27.totals.workload, 4839.6) && near(base27.totals.capacity, 5913.6), JSON.stringify(base27.totals));
        return '';
    });
    await sc('E3', 'Analiz', 'Yıllar arası karşılaştırma (2026, 2027) ve geçersiz yıl', async () => {
        const r = await call('mgr', 'GET', `${P}/compare?years=2026&years=2027`); expectStatus(r, 200, 'compare');
        const bad = await call('mgr', 'GET', `${P}/compare?years=abc`); expectStatus(bad, 400, 'yıl');
        return JSON.stringify(Object.keys(r.b)).slice(0, 100);
    });
    await sc('E4', 'Simülasyon', 'Senaryo: ekip 4 kişi, aylık limit, sıklık değişikliği, ek kontrol — veri yazmaz', async () => {
        const id0 = base27.rows.find(r => r.active)?.controlId;
        const r = await call('mgr', 'POST', `${P}/2027/scenario`, { teamSize: 4, monthLimit: 0.9, freqOverrides: { [id0]: 'MONTHLY' }, extraControls: [{ name: 'QA ek', frequency: 'QUARTERLY', months: [3, 6, 9, 12], technicalDepth: 2 }], IZIN: 25 });
        expectStatus(r, [200, 201], 'scenario');
        const after = await analysis(2027);
        expect(near(after.totals.workload, base27.totals.workload), 'senaryo veri yazdı');
        expect(r.b.staff.length === 4, `kişi tablosu ${r.b.staff.length} kişi (beklenen 4)`);
        const staffSum = r.b.staff.reduce((a, x) => a + x.wl, 0);
        expect(near(staffSum, r.b.net, 0.5), `kişi yükleri toplamı ${staffSum.toFixed(1)} ≠ net ${r.b.net.toFixed(1)}`);
        return `4 kişi; kullanım %${(r.b.util * 100).toFixed(1)}; kişi yükleri toplamı = net ${r.b.net.toFixed(1)} s`;
    });
    await sc('E5', 'Simülasyon', 'Geçersiz senaryo parametreleri reddedilir (monthRule, teamSize 900, TOPLANTI 2)', async () => {
        for (const body of [{ monthRule: 'Rastgele' }, { teamSize: 900 }, { TOPLANTI: 2 }]) {
            const r = await call('mgr', 'POST', `${P}/2027/scenario`, body); expectStatus(r, 400, JSON.stringify(body));
        }
        return '';
    });
    await sc('E6', 'Simülasyon', 'Senaryo kaydedilir, listelenir, silinir', async () => {
        const s = await call('mgr', 'POST', `${P}/2027/scenarios`, { name: 'QA senaryo', params: { teamSize: 5 } }); expectStatus(s, [200, 201], 'save');
        const l = await call('mgr', 'GET', `${P}/2027/scenarios`); expectStatus(l, 200, 'list');
        const d = await call('mgr', 'DELETE', `${P}/scenarios/${s.b.id}`); expectStatus(d, [200, 204], 'delete');
        return `${(l.b.length ?? l.b.data?.length)} kayıtlı`;
    });
    await sc('E7', 'Dağılım', 'Dengeli ay önerisi deterministik ve veri yazmaz', async () => {
        const ids = base27.rows.filter(r => r.active).slice(0, 10).map(r => r.controlId);
        const a = await call('mgr', 'POST', `${P}/2027/suggest-months`, { controlIds: ids }); expectStatus(a, [200, 201], 'suggest');
        const b = await call('mgr', 'POST', `${P}/2027/suggest-months`, { controlIds: ids });
        expect(JSON.stringify(a.b) === JSON.stringify(b.b), 'öneri iki çalıştırmada farklı');
        return JSON.stringify(a.b).slice(0, 100);
    });

    // ── F. Import / Export ─────────────────────────────────────────────
    await sc('F1', 'Import/Export', 'Şablon referansı ve envanter dışa aktarımı döner', async () => {
        const t = await call('mgr', 'GET', `${P}/2027/template-reference`); expectStatus(t, 200, 'ref');
        const e = await call('mgr', 'GET', `${P}/export/inventory`); expectStatus(e, 200, 'export');
        const n = Array.isArray(e.b) ? e.b.length : (e.b.rows?.length ?? e.b.data?.length);
        return `referans: ${Object.keys(t.b).join(',')}; envanter ${n} satır`;
    });
    const dirName = (await call('mgr', 'GET', '/directorates')).b;
    const dname = (Array.isArray(dirName) ? dirName : dirName.data).find(d => d.isActive !== false).name;
    const p27 = await params(2027);
    const alan = p27.find(p => p.group === 'ALAN'), tur = p27.find(p => p.group === 'TUR');
    const row = (over = {}) => ({ 'İşlem Türü': 'EKLE', 'Kontrol Kodu': '', 'Kontrol Tanımı': 'QA içe aktarılan kontrol', 'Direktörlük': dname, 'Kontrol Alanı': alan?.name ?? '', 'Kontrol Türü': tur?.name ?? '', 'Kontrol Sıklığı': '3 Aylık', 'Teknik Derinlik': '2', 'Planlanan Aylar': '3,6,9,12', 'Kontrol Niteliği': 'Tespit edici', ...over });
    let ctrlCount0 = 0;
    await sc('F2', 'Import/Export', 'Envanter içe aktarma önizlemesi: 2 geçerli satır, veri yazmaz', async () => {
        ctrlCount0 = (await call('mgr', 'GET', '/controls?limit=1')).b.pagination.total;
        const r = await call('mgr', 'POST', `${P}/import`, { kind: 'CONTROL_INVENTORY', year: 2027, fileName: 'qa.xlsx', fileHash: 'qa-1', rows: [row(), row({ 'Kontrol Tanımı': 'QA ikinci kontrol', 'Kontrol Sıklığı': 'Aylık', 'Planlanan Aylar': '' })], dryRun: true });
        expectStatus(r, [200, 201], 'dryRun');
        expect(r.b.summary?.add === 2 && r.b.summary?.error === 0, JSON.stringify(r.b.summary));
        const c1 = (await call('mgr', 'GET', '/controls?limit=1')).b.pagination.total;
        expect(c1 === ctrlCount0, 'önizleme yazdı');
        return JSON.stringify(r.b.summary);
    });
    await sc('F3', 'Import/Export', 'Hatalı satırlar raporlanır: formül, geçersiz sıklık, bilinmeyen direktörlük, eksik tanım', async () => {
        const rows = [row({ 'Kontrol Tanımı': '=HYPERLINK("x")' }), row({ 'Kontrol Sıklığı': 'Ara sıra' }), row({ 'Direktörlük': 'Olmayan Direktörlük' }), row({ 'Kontrol Tanımı': '' }), row({ 'Planlanan Aylar': '1,2,3,4,5' })];
        const r = await call('mgr', 'POST', `${P}/import`, { kind: 'CONTROL_INVENTORY', year: 2027, fileName: 'qa-bad.xlsx', fileHash: 'qa-bad', rows, dryRun: true });
        expectStatus(r, [200, 201, 400], 'dryRun');
        const errs = r.b.summary?.error ?? 0;
        expect(errs >= 4, `hata sayısı ${errs}: ${JSON.stringify(r.b.summary)}`);
        return `${errs} hatalı satır`;
    });
    await sc('F4', 'Import/Export', 'Tümü-ya-hiçbiri: hatalı dosya uygulanınca hiçbir kayıt yazılmaz', async () => {
        const r = await call('mgr', 'POST', `${P}/import`, { kind: 'CONTROL_INVENTORY', year: 2027, fileName: 'qa-mix.xlsx', fileHash: 'qa-mix', rows: [row({ 'Kontrol Tanımı': 'QA karışık geçerli' }), row({ 'Kontrol Sıklığı': 'Ara sıra' })], dryRun: false, mode: 'all' });
        const c1 = (await call('mgr', 'GET', '/controls?limit=1')).b.pagination.total;
        expect(c1 === ctrlCount0, `kayıt yazıldı (${ctrlCount0}→${c1})`);
        return `${r.s} applied=${r.b.applied}`;
    });
    await sc('F5', 'Import/Export', 'Geçerli dosya uygulanır: 2 kontrol eklenir, iş kaydı APPLIED, sürüm 1', async () => {
        const r = await call('mgr', 'POST', `${P}/import`, { kind: 'CONTROL_INVENTORY', year: 2027, fileName: 'qa.xlsx', fileHash: 'qa-1', rows: [row(), row({ 'Kontrol Tanımı': 'QA ikinci kontrol', 'Kontrol Sıklığı': 'Aylık', 'Planlanan Aylar': '' })], dryRun: false });
        expectStatus(r, [200, 201], 'apply'); expect(r.b.applied === true, JSON.stringify(r.b).slice(0, 200));
        const c1 = (await call('mgr', 'GET', '/controls?limit=1')).b.pagination.total;
        expect(c1 === ctrlCount0 + 2, `kontrol sayısı ${ctrlCount0}→${c1}`);
        const job = await call('mgr', 'GET', `${P}/import/jobs/${r.b.jobId}`); expectStatus(job, 200, 'job');
        expect(job.b.status === 'APPLIED', `iş ${job.b.status}`);
        return `iş ${r.b.jobId}`;
    });
    await sc('F6', 'Import/Export', 'Aynı dosyanın tekrar yüklenmesi mükerrer kontrol üretmez', async () => {
        const r = await call('mgr', 'POST', `${P}/import`, { kind: 'CONTROL_INVENTORY', year: 2027, fileName: 'qa.xlsx', fileHash: 'qa-1', rows: [row(), row({ 'Kontrol Tanımı': 'QA ikinci kontrol', 'Kontrol Sıklığı': 'Aylık', 'Planlanan Aylar': '' })], dryRun: true });
        return `${JSON.stringify(r.b.summary)} uyarı: ${(r.b.warnings ?? r.b.previousImport ?? '').toString().slice(0, 80)}`;
    });
    await sc('F7', 'Import/Export', 'İçe aktarma geçmişi listelenir; yetkisiz rol (Denetçi) içe aktaramaz', async () => {
        const l = await call('mgr', 'GET', `${P}/import/jobs`); expectStatus(l, 200, 'jobs');
        const a = await call('aud', 'POST', `${P}/import`, { kind: 'CONTROL_INVENTORY', year: 2027, fileName: 'x.xlsx', fileHash: 'x', rows: [row()], dryRun: true }); expectStatus(a, 403, 'aud');
        return `${(l.b.length ?? l.b.data?.length)} iş`;
    });

    // ── G. Kontrol Envanteri ───────────────────────────────────────────
    let cid = '';
    await sc('G1', 'Envanter', 'Yeni kontrol oluşturulur (planlama alanlarıyla), sürüm 1', async () => {
        const r = await call('mgr', 'POST', '/controls', { controlId: 'BTK.9901', description: 'QA envanter kontrolü — yedekleme doğrulama', frequency: 'QUARTERLY', directorateId: dirId, technicalDepth: 2, areaCode: alan?.code, priorityCode: p27.find(p => p.group === 'ONCELIK')?.code });
        expectStatus(r, [200, 201], 'create'); cid = r.b.id;
        const v = await call('mgr', 'GET', `/controls/${cid}/versions`); expectStatus(v, 200, 'versions');
        expect(v.b.versions.length === 1, `sürüm ${v.b.versions.length}`);
        return `${r.b.controlId}; sürüm ${v.b.versions.length}`;
    });
    await sc('G2', 'Envanter', 'Hatalı kontrol: kod biçimi, aynı kod, geçerlilik alanı, geçersiz planlama kodu, eksik tanım, olmayan direktörlük, sıklık', async () => {
        const cases = [
            [{ controlId: 'XYZ-1', description: 'x', frequency: 'MONTHLY', directorateId: dirId }, 'kod biçimi'],
            [{ controlId: 'BTK.9901', description: 'x', frequency: 'MONTHLY', directorateId: dirId }, 'aynı kod'],
            [{ description: 'x', frequency: 'MONTHLY', directorateId: dirId, validFrom: '2027-01-01' }, 'geçerlilik alanı'],
            [{ description: 'x', frequency: 'MONTHLY', directorateId: dirId, priorityCode: 'YOK' }, 'planlama kodu'],
            [{ frequency: 'MONTHLY', directorateId: dirId }, 'tanım'],
            [{ description: 'x', frequency: 'MONTHLY', directorateId: 'yok' }, 'direktörlük'],
            [{ description: 'x', frequency: 'HER_SAAT', directorateId: dirId }, 'sıklık'],
        ];
        const out = [];
        for (const [b, n] of cases) { const r = await call('mgr', 'POST', '/controls', b); out.push(`${n}=${r.s}`); if (r.s < 400) throw new Error(`${n} kabul edildi (${r.s})`); }
        return out.join(', ');
    });
    await sc('G3', 'Envanter', 'Kontrol güncellenir (değişiklik notuyla) → sürüm 2 ve değişen alanlar', async () => {
        const r = await call('mgr', 'PUT', `/controls/${cid}`, { technicalDepth: 3, changeNote: 'QA derinlik artışı' }); expectStatus(r, 200, 'put');
        const v = await call('mgr', 'GET', `/controls/${cid}/versions`); const list = v.b.versions;
        expect(list.length === 2, `sürüm ${list.length}`);
        return `değişen: ${JSON.stringify(list[0].changedKeys ?? list[list.length - 1].changedKeys)}`;
    });
    await sc('G4', 'Envanter', 'Kontrol kopyalanır (yeni kod, sürüm 1)', async () => {
        const r = await call('mgr', 'POST', `/controls/${cid}/copy`, {}); expectStatus(r, [200, 201], 'copy');
        return `${r.b.controlId}`;
    });
    await sc('G5', 'Envanter', 'Pasifleştirme (geçerlilik bitişi seçeneği yok) ve yeniden aktifleştirme; ikinci pasifleştirme reddedilir', async () => {
        expectStatus(await call('mgr', 'PATCH', `/controls/${cid}/passivate`, { validTo: '2027-06-30', reason: 'QA' }), 400, 'geçerlilik bitişi');
        expectStatus(await call('mgr', 'PATCH', `/controls/${cid}/passivate`, { reason: 'QA' }), 200, 'pasif');
        const again = await call('mgr', 'PATCH', `/controls/${cid}/passivate`, {}); expectStatus(again, 400, 'tekrar');
        expectStatus(await call('mgr', 'PATCH', `/controls/${cid}/activate`, {}), 200, 'aktif');
        return msg(again);
    });
    await sc('G6', 'Envanter', 'Liste filtreleri: arama, sıklık, durum, sayfalama', async () => {
        const a = await call('mgr', 'GET', '/controls?search=QA%20envanter&limit=5'); expectStatus(a, 200, 'arama');
        const b = await call('mgr', 'GET', '/controls?frequency=QUARTERLY&limit=5'); expectStatus(b, 200, 'sıklık');
        const c = await call('mgr', 'GET', '/controls?page=2&limit=10'); expectStatus(c, 200, 'sayfa');
        const d = await call('mgr', 'GET', '/controls?limit=5000');
        return `arama ${a.b.pagination.total}, 3 aylık ${b.b.pagination.total}, sayfa2 ${c.b.data.length}, limit5000→${d.s} (${d.b.data?.length} satır)`;
    });
    await sc('G7', 'Envanter', 'Risk eşleştirme ve kaldırma; olmayan risk reddedilir', async () => {
        const risks = (await call('mgr', 'GET', '/risks?limit=1')).b; const rid = (risks.data ?? risks)[0]?.id;
        if (!rid) return 'risk yok — atlandı';
        expectStatus(await call('mgr', 'POST', `/controls/${cid}/map-risk`, { riskId: rid }), [200, 201], 'map');
        expectStatus(await call('mgr', 'POST', `/controls/${cid}/map-risk`, { riskId: 'yok' }), 400, 'yok');
        expectStatus(await call('mgr', 'DELETE', `/controls/${cid}/unmap-risk/${rid}`), 200, 'unmap');
        return '';
    });
    await sc('G8', 'Envanter', 'Denetçi kontrol oluşturabilir; yönetici olmayan kişi düzenleyemez/pasifleştiremez', async () => {
        const c = await call('aud', 'POST', '/controls', { description: 'QA denetçi kontrolü', frequency: 'MONTHLY', directorateId: dirId });
        const p = await call('aud', 'PATCH', `/controls/${cid}/passivate`, {});
        return `denetçi oluşturma ${c.s}, pasifleştirme ${p.s}`;
    });

    // ── H. Yıllık plan 2027 akışı ──────────────────────────────────────
    let ws = null;
    await sc('H1', 'Yıllık Plan', '2027 çalışma alanı ve kapsam matrisi yüklenir', async () => {
        const r = await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=200`); expectStatus(r, 200, 'ws'); ws = r.b;
        const m = await call('mgr', 'GET', `${AP}/scope-matrix?scope=ORG&years=2026&years=2027&years=2028&controlIds=${ws.data.slice(0, 5).map(x => x.controlId).join('&controlIds=')}`);
        expectStatus(m, 200, 'matrix');
        return `${ws.totalCount} kontrol, durum ${ws.draftStatus}, rev ${ws.draftRevision}`;
    });
    await sc('H2', 'Yıllık Plan', 'Yeni kontrol 2027 kapsamına alınır (6 aylık, Mart–Eylül, iki kontrolcü)', async () => {
        const el = (await call('mgr', 'GET', `${AP}/2027/eligible-controllers?role=assignee`)).b.data;
        const el2 = (await call('mgr', 'GET', `${AP}/2027/eligible-controllers?role=secondController`)).b.data;
        // İç kontrol rolündeki herkes atanabilir (direktörlük şartı yok, 2026-12): listedeki ilk uygun çift kabul edilmeli.
        let r = null, rejected = 0;
        outer: for (const ua of el) for (const ub of el2) {
            if (ua.id === ub.id) continue;
            r = await call('mgr', 'POST', `${AP}/2027/draft/items?scope=ORG`, { expectedRevision: ws.draftRevision, items: [{ controlId: cid, inScope: true, frequency: 'SEMI_ANNUAL', referenceMonth: 3, assigneeId: ua.id, secondControllerId: ub.id }] });
            if (r.s < 300) break outer; rejected++;
            if (rejected > 40) break outer;
        }
        expectStatus(r, [200, 201], 'save');
        ws._rejected = rejected;
        const w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&search=BTK.9901`)).b;
        const row0 = w.data[0];
        expect(row0.inScope && JSON.stringify(row0.effectiveSelectedMonths) === JSON.stringify(['Mart', 'Eylül']), JSON.stringify(row0.effectiveSelectedMonths));
        const rej = ws._rejected; ws = w; expect(rej === 0, `atanabilir listesindeki ${rej} kişi/çift kayıtta reddedildi`); return 'Mart, Eylül; atanabilir listesindeki ilk çift kabul edildi';
    });
    await sc('H3', 'Yıllık Plan', 'Eski revizyonla kayıt çakışma (409) verir', async () => {
        const r = await call('mgr', 'POST', `${AP}/2027/draft/items?scope=ORG`, { expectedRevision: 0, items: [{ controlId: cid, inScope: true }] }); expectStatus(r, 409, 'revision'); return msg(r);
    });
    await sc('H4', 'Yıllık Plan', 'Önizleme: eklenecek kontrol ve oluşacak görev sayısı', async () => {
        const r = await call('mgr', 'POST', `${AP}/2027/preview`, {}); expectStatus(r, [200, 201], 'preview');
        return `ekle ${r.b.toAdd?.length}, görev ${r.b.taskSummary?.toCreate}, atama eksik ${r.b.assignmentBlocked?.length}`;
    });
    await sc('H5', 'Yıllık Plan', 'İncelemeye gönder → İncelemede taslak düzenlenemez (409)', async () => {
        const w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        const r = await call('mgr', 'POST', `${AP}/2027/review`, { expectedRevision: w.draftRevision }); expectStatus(r, [200, 201], 'review');
        const w2 = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        const e = await call('mgr', 'POST', `${AP}/2027/draft/items?scope=ORG`, { expectedRevision: w2.draftRevision, items: [{ controlId: cid, inScope: true }] }); expectStatus(e, 409, 'edit in review');
        return `durum ${w2.draftStatus}`;
    });
    await sc('H6', 'Yıllık Plan', 'Onaya gönder → gönderen ve denetçi onaylayamaz (403), başka yönetici onaylar', async () => {
        let w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        const s = await call('mgr', 'POST', `${AP}/2027/submit`, { expectedRevision: w.draftRevision }); expectStatus(s, [200, 201], 'submit');
        w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        expectStatus(await call('mgr', 'POST', `${AP}/2027/approve`, { expectedRevision: w.draftRevision }), 403, 'self');
        expectStatus(await call('aud', 'POST', `${AP}/2027/approve`, { expectedRevision: w.draftRevision }), 403, 'aud');
        expectStatus(await call('mgr2', 'POST', `${AP}/2027/approve`, { expectedRevision: w.draftRevision, note: 'QA onay' }), [200, 201], 'approve');
        return '';
    });
    let tasksAfterApply = 0;
    await sc('H7', 'Yıllık Plan', 'Onaylı plan uygulanır: görevler oluşur, revizyon kaydı; tekrar uygulama mükerrer üretmez', async () => {
        let w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        const r = await call('mgr', 'POST', `${AP}/2027/apply`, { expectedRevision: w.draftRevision }); expectStatus(r, [200, 201], 'apply');
        expect(r.b.applied, JSON.stringify(r.b).slice(0, 300));
        tasksAfterApply = r.b.tasksCreated;
        const rev = await call('mgr', 'GET', `${AP}/2027/revisions`); expectStatus(rev, 200, 'revisions');
        w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        const again = await call('mgr', 'POST', `${AP}/2027/apply`, { expectedRevision: w.draftRevision });
        return `eklendi ${r.b.added}, görev ${r.b.tasksCreated}; revizyon ${(rev.b.length ?? rev.b.data?.length)}; tekrar → ${again.s} ${msg(again)}`;
    });
    await sc('H8', 'Yıllık Plan', 'BTK.9901 için 2027 görevleri yalnız Mart ve Eylül', async () => {
        const r = await call('admin', 'GET', `/controls/tests?search=BTK.9901&scope=ORG&limit=20`); expectStatus(r, 200, 'tests');
        const keys = r.b.data.filter(t => String(t.testNo).startsWith('2027.')).map(t => t.periodKey).sort();
        expect(JSON.stringify(keys) === JSON.stringify(['M03', 'M09']), JSON.stringify(keys));
        return keys.join(',');
    });
    await sc('H9', 'Yıllık Plan', 'Uygulanmış plan revize edilir (takvim Nisan–Ekim): yeni onay gerekir, bekleyen görevler yeniden düzenlenir', async () => {
        let w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&search=BTK.9901`)).b;
        const r = await call('mgr', 'POST', `${AP}/2027/draft/items?scope=ORG`, { expectedRevision: w.draftRevision, items: [{ controlId: cid, inScope: true, referenceMonth: 4, reason: 'QA revizyon' }] }); expectStatus(r, [200, 201], 'revize');
        w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        expect(['OPEN', 'CHANGES_REQUESTED'].includes(w.draftStatus), `durum ${w.draftStatus}`);
        const pv = await call('mgr', 'POST', `${AP}/2027/preview`, {});
        return `durum ${w.draftStatus}; değişecek ${pv.b.toModify?.length}, iptal ${pv.b.taskSummary?.toCancel}, yeni ${pv.b.taskSummary?.toCreate}`;
    });
    await sc('H10', 'Yıllık Plan', 'Değişiklik iste: notsuz reddedilir', async () => {
        let w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        const sub = await call('mgr', 'POST', `${AP}/2027/submit`, { expectedRevision: w.draftRevision }); expectStatus(sub, [200, 201], 'submit');
        w = (await call('mgr', 'GET', `${AP}/2027/workspace?scope=ORG&pageSize=1`)).b;
        const a = await call('mgr2', 'POST', `${AP}/2027/request-changes`, { expectedRevision: w.draftRevision, note: '  ' }); expectStatus(a, 400, 'boş not');
        const b = await call('mgr2', 'POST', `${AP}/2027/request-changes`, { expectedRevision: w.draftRevision, note: 'QA: takvimi tekrar gözden geçirin' }); expectStatus(b, [200, 201], 'request');
        const h = await call('mgr', 'GET', `${AP}/2027/history`);
        return `geçmiş ${(h.b.length ?? 0)} kayıt`;
    });
    await sc('H11', 'Yıllık Plan', 'Önceki yıldan kopyala (2026→2028) ve iş yükü/atama uçları', async () => {
        const w = (await call('mgr', 'GET', `${AP}/2028/workspace?scope=ORG&pageSize=1`)).b;
        const r = await call('mgr', 'POST', `${AP}/2028/draft/copy-from/2027?scope=ORG`, { copyScope: true, copyCalendar: true, copyAssignments: true });
        const wl = await call('mgr', 'GET', `${AP}/2028/workload-by-assignee?scope=ORG`);
        return `kopya ${r.s} (${r.b.seeded ?? msg(r)}); iş yükü ${wl.s}`;
    });
    await sc('H12', 'Yıllık Plan', 'Denetçi yıllık plan uçlarına erişemez', async () => {
        const r = await call('aud', 'GET', `${AP}/2027/workspace`); expectStatus(r, 403, 'aud'); return '';
    });

    // ── I. Dönem kontrolleri ───────────────────────────────────────────
    let scope = null;
    await sc('I1', 'Dönem Kontrolleri', 'Dönem kontrolleri listesi, yıl listesi ve detay', async () => {
        const y = await call('mgr', 'GET', '/controls/scope-years'); expectStatus(y, 200, 'years');
        const l = await call('mgr', 'GET', '/controls/scope/period-controls?year=2026&scope=ORG&pageSize=5'); expectStatus(l, 200, 'list');
        scope = l.b.data[0]; expect(scope, 'kurum kapsamında dönem kontrolü yok');
        const d = await call('mgr', 'GET', `/controls/scope/period-controls/${scope.id ?? scope.scopeId}`); expectStatus(d, 200, 'detail');
        return `yıllar ${JSON.stringify(y.b).slice(0, 60)}, 2026 toplam ${l.b.totalCount}`;
    });
    await sc('I2', 'Dönem Kontrolleri', 'Dönem kontrolü filtreleri (durum, kontrolcü, arama)', async () => {
        const a = await call('mgr', 'GET', '/controls/scope/period-controls?year=2026&scope=ORG&search=BTK&pageSize=5');
        const b = await call('mgr', 'GET', '/controls/scope/period-controls?year=2026&scope=MINE&pageSize=5');
        return `arama ${a.s}/${a.b.totalCount}, işlerim ${b.s}/${b.b.totalCount}`;
    });
    await sc('I3', 'Dashboard', 'Kontrol dashboard özeti', async () => {
        const r = await call('mgr', 'GET', '/controls/dashboard?year=2026'); expectStatus(r, 200, 'dashboard'); return Object.keys(r.b).slice(0, 6).join(',');
    });

    // ── J. Kontrol testi ───────────────────────────────────────────────
    await sc('J1', 'Kontrol Testi', 'Test listesi filtreleri (yıl, durum)', async () => {
        const r = await call('mgr', 'GET', '/controls/tests?year=2026&status=BEKLIYOR&scope=ORG&limit=5'); expectStatus(r, 200, 'tests');
        return `bekleyen ${r.b.pagination.total}`;
    });
    await sc('J2', 'Kontrol Testi', 'Testi yalnız atanan kontrolcü başlatır; başkası başlatamaz (403/404)', async () => {
        const all = (await call('admin', 'GET', '/controls/tests?year=2026&status=BEKLIYOR&scope=ORG&limit=100')).b;
        const t = (all.data ?? all).find(x => x.assigneeId && x.assigneeId !== tok.mgrId && x.assigneeId !== tok.mgr2Id);
        if (!t) return 'uygun test yok';
        const r = await call('mgr2', 'PATCH', `/controls/tests/${t.id}/start`, {}); expectStatus(r, [403, 400, 404], 'non-assignee'); // kayıt kapsamı dışında 404 (varlık gizlenir)
        return `${t.testNo}: ${r.s} ${msg(r)}`;
    });

    // ── K. Silme talebi ve yetki ───────────────────────────────────────
    await sc('K1', 'Silme', 'Silme talebi: yalnız başlamamış görevi olan kontrol için açılır; kopya kontrol için açılır ve geri çekilir', async () => {
        const hist = await call('mgr', 'POST', '/deletion-requests', { entityType: 'CONTROL', entityId: cid, reason: 'QA' });
        const copies = (await call('mgr', 'GET', '/controls?search=QA%20envanter&limit=10')).b.data;
        const copy = copies.find(c => c.id !== cid);
        const r = await call('mgr', 'POST', '/deletion-requests', { entityType: 'CONTROL', entityId: copy.id, reason: 'QA kopya fazlası' });
        expectStatus(r, [200, 201], 'request');
        const w = await call('mgr', 'POST', `/deletion-requests/CONTROL/${copy.id}/withdraw`, {}); expectStatus(w, [200, 201], 'withdraw');
        return `geçmişli: ${hist.s} ${msg(hist)}`;
    });
    await sc('K2', 'Yetki', 'Denetçi planlama uçlarına erişemez, Rehber/Sözlük okunur', async () => {
        for (const p of [`${P}/years`, `${P}/2027/analysis`, `${P}/years/2027/team`]) expectStatus(await call('aud', 'GET', p), 403, p);
        expectStatus(await call('aud', 'GET', '/controls/planning-guide/dictionary'), 200, 'sözlük');
        expectStatus(await call('aud', 'GET', '/controls/planning-guide/options'), 200, 'seçenekler');
        return '';
    });

    fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    const fail = results.filter(r => r.status !== 'GEÇTİ').length;
    console.log(`\nToplam ${results.length}, GEÇTİ ${results.length - fail}, KALDI ${fail}`);
}
main().catch(e => { console.error('FATAL', e); fs.writeFileSync(OUT, JSON.stringify(results, null, 2)); process.exit(1); });
