import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { Workbook } from 'exceljs';

/**
 * Yıllık plan uçtan uca mutlu yol (7 adım):
 * 1) plan taslağı hazırlanır → 2) onaya gönderilir (gönderen kendi planını onaylayamaz)
 * → 3) başka yönetici notla onaylar → 4) onaylı plan uygulanır → 5) ana kontrol güncellenir
 * → 6) sürüm etki sinyali Akış Sağlığı'nda görünür → 7) etki kararı uygulanınca sinyal kendiliğinden kaybolur.
 */
const API = 'http://127.0.0.1:3099/api';
const PASSWORD = 'TestE2E1234!';
const YEAR = new Date().getFullYear() + 1; // Akış Sağlığı yıl seçicisi ±1 yıl gösterir
const CONTROL_NAME = 'E2E Plan Akışı Kontrolü';

async function login(page: Page, email: string): Promise<string> {
    const response = await page.request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
    const tokens = await json<{ accessToken: string; refreshToken?: string }>(response);
    await page.addInitScript(({ accessToken, refreshToken }) => {
        if (!localStorage.getItem('accessToken')) localStorage.setItem('accessToken', accessToken);
        if (refreshToken && !localStorage.getItem('refreshToken')) localStorage.setItem('refreshToken', refreshToken);
    }, tokens);
    return tokens.accessToken;
}

/** Dev sunucusu sayfayı ilk derlerken gezinti iptal edilebilir (ERR_ABORTED); kısa süre yeniden denenir. */
async function gotoStable(page: Page, url: string) {
    for (let attempt = 0; ; attempt++) {
        try { await page.goto(url, { waitUntil: 'domcontentloaded' }); return; }
        catch (e) { if (attempt >= 2 || !/ERR_ABORTED|Timeout/.test(String(e))) throw e; }
    }
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
async function json<T = any>(res: Awaited<ReturnType<APIRequestContext['get']>>): Promise<T> {
    expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBe(true);
    return res.json() as Promise<T>;
}

test('yıllık plan: hazırla → gönder → başka yönetici onaylar → uygula → kontrol güncelle → sürüm etkisi → sinyal çözülür', async ({ browser, request }) => {
    test.setTimeout(150_000);
    const adminCtx = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' });
    const mgrCtx = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' });
    const admin = await adminCtx.newPage();
    const manager = await mgrCtx.newPage();
    const adminToken = await login(admin, 'playwright-admin@e2e.local');
    const mgrToken = await login(manager, 'playwright-manager@e2e.local');

    // ── 1) Taslak: kontrol kapsama alınır, takvim ve kontrolcüler atanır ─────────────────
    const controls = await json<{ data: Array<{ id: string; name: string; controlId: string }> }>(
        await request.get(`${API}/controls`, { headers: auth(adminToken), params: { search: CONTROL_NAME, limit: '50' } }));
    const control = controls.data.find(c => c.name === CONTROL_NAME);
    expect(control, 'seed kontrolü bulunamadı').toBeTruthy();
    const me = await json<{ id: string }>(await request.get(`${API}/auth/me`, { headers: auth(adminToken) }));
    const mgr = await json<{ id: string }>(await request.get(`${API}/auth/me`, { headers: auth(mgrToken) }));

    await json(await request.put(`${API}/controls/${control!.id}`, {
        headers: auth(adminToken),
        data: { planningYear: new Date().getFullYear(), frequency: 'ANNUAL', technicalDepth: 2, prepHours: 1.5, kindCode: 'TUR02' },
    }));
    await gotoStable(admin, '/controls');
    await expect(admin.getByRole('navigation', { name: 'Kontrol Yönetimi' }).getByRole('link', { name: 'Yıllık Plan' })).toBeVisible();
    const inventory = admin.getByRole('region', { name: 'Kontrol envanteri tablosu' });
    const headers = await inventory.getByRole('columnheader').allTextContents();
    expect(headers.slice(1, 19).map(header => header.replace(/[↑↓]/g, '').trim())).toEqual([
        'Kontrol Kodu', 'Kontrol Tanımı', 'GMY', 'Direktörlük', 'Birim', 'Kontrol Alanı', 'Kontrol Alt Alanı', 'Kontrol Türü',
        'Kontrol Niteliği', 'Kontrol Yöntemi', 'Kontrol Sıklığı', 'Teknik Derinlik', 'Hazırlık Süresi (Saat)',
        'Uygulama Süresi (Saat)', 'Değerlendirme Süresi (Saat)', 'İkinci Kontrolcü Süresi (Saat)', 'Mehaz',
        'Durum',
    ]);
    const row = inventory.getByRole('row').filter({ hasText: control!.controlId });
    await expect(row.getByRole('cell', { name: 'Pasif', exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: 'Operasyonel', exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: '1,5', exact: true })).toBeVisible();
    await expect(row.getByRole('cell').filter({ hasText: /^8\s*Varsayılan$/ })).toHaveAttribute('title', /parametre setinden/);
    await admin.getByText('Kolonlar', { exact: true }).click();
    const unitColumn = admin.getByRole('checkbox', { name: 'Birim', exact: true });
    await unitColumn.uncheck();
    await expect(inventory.getByRole('columnheader', { name: 'Birim', exact: true })).toHaveCount(0);
    await unitColumn.check();
    await expect(inventory.getByRole('columnheader', { name: 'Birim', exact: true })).toBeVisible();
    await admin.getByText('Kolonlar', { exact: true }).click();
    await row.getByRole('checkbox').check();
    await admin.getByRole('button', { name: 'Yıllık BT İç Kontrol Planını Üret' }).click();
    await admin.getByRole('dialog').getByLabel('Plan yılı').fill(String(YEAR));
    await admin.getByRole('button', { name: 'Taslağa al ve takvimi aç' }).click();
    await expect(admin).toHaveURL(new RegExp(`/controls/planning/calendar\\?year=${YEAR}`));
    const beforeApply = await json<{ yearScopes: Array<{ year: number }> }>(
        await request.get(`${API}/controls/${control!.id}`, { headers: auth(adminToken) }));
    expect(beforeApply.yearScopes.some(scope => scope.year === YEAR)).toBe(false);

    const ws0 = await json<{ draftRevision: number }>(await request.get(`${API}/controls/annual-plan/${YEAR}/workspace`, { headers: auth(adminToken) }));
    await json(await request.post(`${API}/controls/annual-plan/${YEAR}/draft/items`, {
        headers: auth(adminToken),
        data: {
            expectedRevision: ws0.draftRevision,
            items: [{ controlId: control!.id, inScope: true, frequency: 'QUARTERLY', referenceMonth: 2, assigneeId: me.id, secondControllerId: mgr.id, reason: 'Playwright plan akışı' }],
        },
    }));

    await gotoStable(admin, `/controls/planning/calendar?year=${YEAR}`);
    const calendarRow = admin.getByRole('row').filter({ hasText: `${YEAR}-${control!.controlId}` });
    const february = calendarRow.getByRole('cell').nth(3);
    const march = calendarRow.getByRole('cell').nth(4);
    await expect(february).toHaveAttribute('data-occurrence-id', /.+/);
    const periodId = await february.getAttribute('data-occurrence-id');
    await calendarRow.getByTitle(/^Şubat:/).dragTo(march);
    await expect(admin.getByRole('dialog').getByLabel('İlk uygulama ayı')).toHaveValue('3');
    await admin.getByRole('dialog').getByRole('button', { name: 'Taslağa kaydet' }).click();
    await expect(calendarRow.getByTitle(/^Mart:/)).toBeVisible();
    await expect(march).toHaveAttribute('data-occurrence-id', periodId!);
    await admin.getByRole('button', { name: 'Geri al', exact: true }).click();
    await expect(calendarRow.getByTitle(/^Şubat:/)).toBeVisible();

    await gotoStable(admin, `/controls/annual-plan?year=${YEAR}`);
    await expect(admin.getByTestId('plan-stepper').getByText('Taslak')).toBeVisible();
    await expect(admin.getByTestId('plan-stepper').locator('li[aria-current="step"]')).toContainText('Taslak');

    // ── 2) Önizle → Onaya Gönder; gönderen kendi planını onaylayamaz ─────────────────────
    await expect(admin.getByRole('heading', { name: 'Aylık İş Yükü Grafiği' })).toHaveCount(0);
    await admin.getByRole('button', { name: 'İş yükünü göster' }).click();
    await expect(admin.getByRole('heading', { name: 'Aylık İş Yükü Grafiği' })).toBeVisible();
    await expect(admin.getByRole('heading', { name: 'Kontrolcü İş Yükü Planı' })).toBeVisible();
    await admin.getByRole('button', { name: 'İş yükünü gizle' }).click();
    await admin.getByRole('button', { name: 'Planı Önizle', exact: true }).click();
    await admin.getByRole('button', { name: 'Onaya Gönder' }).click();
    await expect(admin.getByTestId('plan-stepper').locator('li[aria-current="step"]')).toContainText('Onay Bekliyor');
    await expect(admin.getByText('gönderen kendi planını onaylayamaz')).toBeVisible();
    // Kimin onaylayacağı açıkça yazar (gönderen hariç yetkili yönetici).
    await expect(admin.getByTestId('pending-approval')).toContainText('Onaylayacak');
    await expect(admin.getByTestId('pending-approval')).toContainText('Playwright Yönetici');
    await expect(admin.getByTestId('pending-approval')).toContainText('Gönderen: Playwright Admin');
    await expect(admin.getByRole('button', { name: 'Onayla', exact: true })).toHaveCount(0);

    // ── 3) Başka yönetici: gerekçesiz "Değişiklik İste" kapalı; notla onay ──────────────
    await gotoStable(manager, `/controls/annual-plan?year=${YEAR}`);
    await manager.getByRole('button', { name: 'Değişiklik İste' }).click();
    await expect(manager.getByRole('button', { name: 'Gönder' })).toBeDisabled(); // gerekçe zorunlu
    await manager.getByRole('button', { name: 'Vazgeç' }).click();
    await manager.getByRole('button', { name: 'Onayla', exact: true }).click();
    await manager.getByLabel(/Karar notu/).fill('Kapsam ve takvim uygun');
    await manager.getByRole('dialog').getByRole('button', { name: 'Onayla', exact: true }).click();
    await expect(manager.getByTestId('plan-stepper').locator('li[aria-current="step"]')).toContainText('Onaylandı');
    await manager.getByRole('button', { name: /Karar geçmişi/ }).click();
    await expect(manager.getByTestId('plan-history')).toContainText('Kapsam ve takvim uygun');
    await expect(manager.getByTestId('plan-history')).toContainText('Playwright Yönetici');

    // ── 4) Onaylı plan uygulanır ────────────────────────────────────────────────────────
    await manager.getByRole('button', { name: 'Görev Önizlemesini Aç' }).click();
    await manager.getByRole('button', { name: 'Kontrol Testlerini Üret' }).click();
    await expect(manager.getByTestId('plan-stepper')).toHaveAttribute('data-status', 'APPLIED');
    const scopeVersion = async () => {
        const c = await json<{ yearScopes: Array<{ year: number; controlVersion: number | null }> }>(await request.get(`${API}/controls/${control!.id}`, { headers: auth(adminToken) }));
        return c.yearScopes.find(s => s.year === YEAR)?.controlVersion;
    };
    const appliedVersion = await scopeVersion();
    expect(appliedVersion, 'plan uygulanınca yıl kapsamı oluşmalı').toBeDefined();

    // Sinyal henüz yok: kapsam güncel sürümde.
    const versionFlag = async () => {
        const b = await json<{ columns: Array<{ items: Array<{ title: string; flags?: string[] }> }> }>(
            await request.get(`${API}/workflow/board`, { headers: auth(adminToken), params: { scope: 'ORG', type: 'PERIOD_CONTROL', year: String(YEAR) } }));
        return b.columns.flatMap(c => c.items).filter(i => i.title === CONTROL_NAME && (i.flags ?? []).includes('YENI_SURUM')).length;
    };
    expect(await versionFlag()).toBe(0);

    await gotoStable(admin, `/controls/${control!.id}?year=${new Date().getFullYear()}`);
    const classification = admin.getByRole('region', { name: 'Sınıflandırma ve süreler' });
    await expect(classification.getByText('Operasyonel', { exact: true })).toBeVisible();
    await expect(classification.getByText('Hazırlık (s)', { exact: true })).toBeVisible();
    await expect(classification.getByText('1,5', { exact: true })).toBeVisible();
    await expect(classification.getByText('Varsayılan').first()).toBeVisible();

    // ── 5) Ana kontrol güncellenir (tanım değişimi → sürüm artar) ─────────────────────
    await gotoStable(admin, `/controls/${control!.id}/edit`);
    await expect(admin.getByLabel('Kontrol adı')).toBeVisible();
    await expect(admin.getByLabel('Otomasyon durumu')).toHaveCount(0);
    await expect(admin.getByLabel('Optimizasyon grubu')).toHaveCount(0);
    await admin.getByLabel('Kontrol Niteliği').selectOption('CORRECTIVE');
    await expect(admin.getByLabel('Geçerlilik başlangıcı')).toHaveCount(0);
    await expect(admin.getByLabel('Kontrol önceliği', { exact: true })).toHaveCount(0);
    await admin.getByPlaceholder('Kontrolün kapsamı ve amacını detaylandırın...').fill('Yeni sürümü tetikleyen güncellenmiş kontrol tanımı');
    await admin.getByRole('button', { name: 'Değişiklikleri Kaydet' }).click();
    await expect(admin.getByText('Kontrol Sürümü Etki Analizi')).toBeVisible();   // etki analizi penceresi
    const updated = await json<{ nature: string }>(await request.get(`${API}/controls/${control!.id}`, { headers: auth(adminToken) }));
    expect(updated.nature).toBe('CORRECTIVE');
    const template = await json<{ inventoryColumns: string[]; planColumns: string[] }>(
        await request.get(`${API}/controls/planning/${YEAR}/template-reference`, { headers: auth(adminToken) }));
    expect([...template.inventoryColumns, ...template.planColumns]).not.toContain('Kontrol Önceliği');

    // ── 6) Sinyal İşlem Durumları panosunda görünür (karar verilmeden pencere kapatıldı: "Şimdilik Koru") ──
    await admin.getByRole('button', { name: 'Şimdilik Koru' }).click();
    expect(await versionFlag()).toBe(1);
    // İşlem Durumları (Kanban): kurum görünümü + yıl; dönem kontrolü kartında "Yeni kontrol sürümü" rozeti.
    await gotoStable(admin, '/workflow');
    await admin.getByRole('tab', { name: 'Kurum' }).click();
    await admin.getByLabel('Yıl').selectOption(String(YEAR));
    const card = admin.locator('[data-testid="board-card"][data-entity^="PERIOD_CONTROL:"]').filter({ hasText: CONTROL_NAME });
    await expect(card).toContainText('Yeni kontrol sürümü');

    // ── 7) Etki kararı: yeni sürüm uygulanır → sinyal kendiliğinden kaybolur ──────────────
    await gotoStable(admin, `/controls/${control!.id}/edit?versionImpact=1`);
    await expect(admin.getByText('Kontrol Sürümü Etki Analizi')).toBeVisible();
    await admin.getByRole('combobox').filter({ hasText: 'Mevcut sürümü koru' }).selectOption('APPLY_TO_NOT_STARTED');
    await admin.getByRole('button', { name: 'Kararları Uygula' }).click();
    await expect.poll(versionFlag).toBe(0);
    expect((await scopeVersion()) ?? 0).toBeGreaterThan(appliedVersion ?? 0);

    // ── Kanban sürükle-bırak: aşama atlanamaz, komşu aşamaya taşıma kayda yansır ─────────────
    await gotoStable(admin, '/workflow');
    await admin.getByLabel('Yıl').selectOption(String(YEAR));
    await admin.getByLabel('İşlem türü').selectOption('CONTROL_TEST');
    const todo = admin.getByTestId('column-BEKLIYOR').getByTestId('board-card').first();
    await expect(todo).toBeVisible();
    const entity = (await todo.getAttribute('data-entity'))!;
    const testId = entity.split(':')[1];
    await todo.dragTo(admin.getByTestId('column-ONAYLANDI'));
    await expect(admin.getByText('Aşamalar sırayla ilerler; bir aşama atlanamaz.')).toBeVisible();
    await admin.getByTestId('column-BEKLIYOR').locator(`[data-entity="${entity}"]`).dragTo(admin.getByTestId('column-DEVAM_EDIYOR'));
    await expect(admin.getByTestId('column-DEVAM_EDIYOR').locator(`[data-entity="${entity}"]`)).toBeVisible();
    const moved = await json<{ stage: string; history: Array<{ action: string }> }>(await request.get(`${API}/workflow/CONTROL_TEST/${testId}`, { headers: auth(adminToken) }));
    expect(moved.stage).toBe('DEVAM_EDIYOR');
    expect(moved.history[0].action).toBe('START');

    await adminCtx.close();
    await mgrCtx.close();
});


test('envanter Excel şablonu seçim listeleriyle indirilir ve yeni kontroller içe aktarılır', async ({ page, request }, testInfo) => {
    test.setTimeout(120_000);
    const templateYear = YEAR - 1;
    const token = await login(page, 'playwright-admin@e2e.local');
    const headers = auth(token);
    const gmy = await json<{ id: string; name: string }>(await request.post(`${API}/gmys`, {
        headers, data: { name: 'Excel test GMY' },
    }));
    const directorate = await json<{ id: string; name: string }>(await request.post(`${API}/directorates`, {
        headers, data: { name: 'Excel test direktörlüğü', gmyId: gmy.id },
    }));
    const unit = await json<{ name: string }>(await request.post(`${API}/controls/planning/org-units`, {
        headers, data: { name: 'Excel test birimi', directorateId: directorate.id },
    }));
    const area = await json<{ name: string }>(await request.post(`${API}/controls/planning/years/${templateYear}/params`, {
        headers, data: { group: 'ALAN', code: 'TEST_EXCEL', name: 'Excel test alanı' },
    }));
    await gotoStable(page, '/controls');
    await page.getByRole('link', { name: 'İçe Aktar', exact: true }).click();
    await page.getByLabel('Planlama yılı').selectOption(String(templateYear));
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Boş şablonu indir' }).click(),
    ]);
    const workbook = new Workbook();
    await workbook.xlsx.readFile(await download.path());
    const entry = workbook.getWorksheet('01 – Kontrol Girişi')!;
    expect(entry.actualRowCount).toBe(1);
    expect(workbook.getWorksheet('05 – Mevzuat ve Risk Eşleştirme')?.actualRowCount).toBe(1);
    const columns = new Map<string, number>();
    entry.getRow(1).eachCell((cell, index) => columns.set(cell.text, index));
    expect([...columns.keys()]).toEqual(expect.arrayContaining([
        'Kontrol Kodu', 'Kontrol Tanımı', 'GMY', 'Direktörlük', 'Birim', 'Kontrol Alanı', 'Kontrol Alt Alanı',
        'Kontrol Türü', 'Kontrol Niteliği', 'Kontrol Yöntemi', 'Kontrol Sıklığı', 'Teknik Derinlik',
        'Hazırlık Süresi (Saat)', 'Uygulama Süresi (Saat)', 'Değerlendirme Süresi (Saat)',
        'İkinci Kontrolcü Süresi (Saat)', 'Mehaz', 'Test Adımları', 'İletişim Kişisi', 'Kontrolör Notu',
    ]));
    expect(columns.has('Planlama Yılı')).toBe(false);
    expect(columns.has('Kontrol No')).toBe(false);
    expect(columns.has('Kontrol Adı')).toBe(false);
    expect(columns.has('Yıl Kapsamı')).toBe(false);
    expect(columns.has('Envanter Durumu')).toBe(false);
    expect(columns.has('Durum')).toBe(false);
    const retiredHeaders = [
        'Otomasyon Durumu', 'Otomasyon Potansiyeli', 'Otomasyon Türü',
        'Uygulama Zorluğu', 'Veri Erişilebilirliği', 'Veri Kaynağı', 'Optimizasyon Grubu',
    ];
    expect([...columns.keys()].filter(header => retiredHeaders.includes(header))).toEqual([]);
    const referenceSheet = workbook.getWorksheet('03 – Geçerli Parametreler')!;
    expect(JSON.stringify(referenceSheet.getSheetValues())).not.toMatch(/Otomasyon|Optimizasyon|Uygulama Zorluğu|Veri Erişilebilirliği/);
    const frequencyColumn = columns.get('Kontrol Sıklığı')!;
    const rule = entry.getCell(2, frequencyColumn).dataValidation;
    expect(rule.type).toBe('list');
    expect(entry.getCell(3001, frequencyColumn).dataValidation).toEqual(rule);
    const names = workbook.definedNames.getRanges(rule.formulae[0]).ranges;
    expect(names).toHaveLength(1);
    const choices = workbook.getWorksheet('SecimListeleri')!;
    const optionCells = names[0].split('!')[1].replace(/\$/g, '').split(':');
    const optionColumn = choices.getCell(optionCells[0]).col;
    const options = choices.getColumn(Number(optionColumn)).values;
    expect(options).toEqual(expect.arrayContaining(['3 Aylık', '6 Aylık', 'Yıllık']));
    expect(entry.getCell(2, columns.get('Birim')!).dataValidation.formulae[0]).toContain('INDIRECT');
    expect(entry.getCell(2, columns.get('Hazırlık Süresi (Saat)')!).dataValidation.type).toBe('decimal');

    const frequencies = [['3 Aylık', 'QUARTERLY'], ['6 Aylık', 'SEMI_ANNUAL'], ['Yıllık', 'ANNUAL']];
    frequencies.forEach(([label], index) => {
        const values = {
            'İşlem Türü': 'EKLE', 'Kontrol Tanımı': `Şablon gidiş dönüş testi – ${label}`,
            'GMY': gmy.name, 'Direktörlük': directorate.name, 'Birim': unit.name,
            'Kontrol Alanı': area.name, 'Kontrol Türü': 'Teknik', 'Kontrol Niteliği': 'Önleyici',
            'Kontrol Sıklığı': label, 'Teknik Derinlik': 2, 'Hazırlık Süresi (Saat)': 1.5,
            'Test Adımları': 'Kanıtı inceleyin.', 'İletişim Kişisi': 'playwright-manager@e2e.local', 'Kontrolör Notu': 'Örnek not.',
            'Geçerlilik Başlangıcı': `${templateYear}-01-01`,
        };
        for (const [title, value] of Object.entries(values)) entry.getCell(index + 2, columns.get(title)!).value = value;
    });
    // Önceki şablonlardan eklenen sütunlar kontrol verisini değiştirmez.
    entry.getCell(1, columns.size + 1).value = 'Otomasyon Durumu';
    entry.getCell(2, columns.size + 1).value = 'Otomatik';
    const path = testInfo.outputPath('Kontrol_Envanteri_Dolu.xlsx');
    await workbook.xlsx.writeFile(path);
    await page.locator('input[type=file]').setInputFiles(path);
    await expect(page.getByRole('heading', { name: '4. Değişikliklerin ön izlemesi' })).toBeVisible({ timeout: 30_000 });
    const rowErrors = await page.getByRole('cell').filter({ hasText: /Kritik:/ }).allTextContents();
    expect(rowErrors).toEqual([]);
    const approveImport = page.getByRole('button', { name: 'Aktarımı onayla' });
    await expect(approveImport).toBeEnabled();
    await approveImport.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Aktar', exact: true }).click();
    await expect(page.getByText('Aktarım tamamlandı.', { exact: true })).toBeVisible({ timeout: 30_000 });
    const saved = await json<{ data: Array<{ frequency: string; prepHours: number; directorateId: string; automation: string; testSteps: string; notes: string; contactPersonId: string }> }>(
        await request.get(`${API}/controls`, { headers, params: { search: 'Şablon gidiş dönüş testi' } }),
    );
    expect(saved.data.map(control => control.frequency).sort()).toEqual(frequencies.map(([, code]) => code).sort());
    expect(saved.data.every(control => control.prepHours === 1.5 && control.directorateId === directorate.id
        && control.automation === 'MANUAL' && control.testSteps === 'Kanıtı inceleyin.' && control.notes === 'Örnek not.' && control.contactPersonId)).toBe(true);

    await page.getByRole('tab', { name: 'Export ve şablonlar' }).click();
    const [backup] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: /Mevcut kontrol envanterini dışa aktar/ }).click(),
    ]);
    const exported = new Workbook();
    await exported.xlsx.readFile(await backup.path());
    const linked = exported.getWorksheet('05 – Mevzuat ve Risk Eşleştirme')!;
    expect(linked.getRow(2).values).toEqual(expect.arrayContaining(['Risk', 'R-PW-001', 'PRIMARY']));
    const xlsxPath = testInfo.outputPath('Kontrol_Envanteri_Yeniden_Ice_Aktar.xlsx');
    await backup.saveAs(xlsxPath);
    await page.getByRole('tab', { name: 'Import', exact: true }).click();
    const response = page.waitForResponse(request => request.url().endsWith('/controls/planning/import') && request.request().method() === 'POST');
    await page.locator('input[type=file]').setInputFiles(xlsxPath);
    const preview = await (await response).json();
    expect(preview.summary, JSON.stringify(preview.rows?.filter((row: { action: string }) => row.action !== 'nochange'))).toMatchObject({ add: 0, update: 0, error: 0, links: { existing: 1, add: 0, error: 0 } });
    await expect(page.getByRole('button', { name: 'Aktarımı onayla' })).toBeDisabled();
});
