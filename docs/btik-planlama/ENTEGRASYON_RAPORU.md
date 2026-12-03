# BTİK Planlama Platformu → Kontrol Yönetimi Entegrasyon Raporu

Tarih: 2026-12-02 · Dal: `feat/kontrol-planlama-platformu` (worktree `.claude/worktrees/kontrol-planlama`, **commit/push yok**) · Durum: **izole test ortamında çalışır, incelemeye hazır; canlıya hiçbir şey gitmedi.**

Kaynak: `BTIK_Planlama_Platformu_v1.1` (saf JS/IndexedDB uygulaması; 18 modül, 4.264 satır JS). Analiz ve onaylanan mimari kararlar: §1. Aşama 1 ayrıntısı: side-session notlarındaki `btik-entegrasyon-asama1-analiz.md`.

## 1. Onaylanan mimari kararlar (2026-12-02)

| Karar | Seçim |
|---|---|
| Yıllık plan ve sürüm modeli | Mevcut `ControlYearScope` (yıllık plan kaydı) + `AnnualPlanDraft` (taslak/onay) **genişletildi**; yeni `ControlVersion` (kontrol sürümleri) ve `AnnualPlanRevision` (onaylı plan snapshot'ı) |
| Parametre versiyonlama | **Yıl bazlı set** (`PlanningParameter`): yeni yıl önceki yıldan kopyalanır; onay sürecindeki/onaylı/arşiv yılın seti kilitli |
| Sıklık | `ControlFrequency`'e 2 aylık / 4 aylık eklendi; günlük kontrol iş yüküne yansır, görev açılmaz; yeni görevlerin hedef tarihi tatili atlar |
| Ek kapsam | Otomasyon fırsatları, planlama simülasyonu, optimizasyon grupları, Birim (direktörlük altı) — hepsi dahil |
| Alınmayan | HTML'in "Yedekleme / ortak dosya modu" (sunucu DB + denetim izi karşılıyor) |

## 2. Fonksiyon eşleştirme matrisi (sonuç)

| HTML modülü | GRC karşılığı | Yöntem |
|---|---|---|
| 1 Dashboard | Kontrol Yönetimi › Ana Sayfa ve Dashboard (`/controls/planning`) | Yeni; tüm KPI'lar backend hesap motorundan |
| 2 Kontrol Envanteri | Mevcut `/controls` + form/detay genişletildi (planlama nitelikleri, Sürümler sekmesi, Kopyala, geçerlilik tarihli pasifleştirme) | Genişletme |
| 3 Yıllık Plan | Mevcut `/controls/annual-plan` (+ İncelemede durumu, yıla özel süre/derinlik/öncelik/başlangıç-bitiş, onaylı revizyon listesi) | Genişletme |
| 4 Takvim | `/controls/planning/calendar` (yıllık matris, aylık, çeyreklik, personel, organizasyon, periyot, kategori; ay taşıma) | Yeni |
| 5 Periyodik Dağılım | `/controls/planning/distribution` (+ dengeli dağıtım önerisi, ön izlemeli) | Yeni |
| 6 Ekip ve Kapasite | `/controls/planning/team` (mevcut kullanıcılar; yıl bazlı kapasite profili; otomatik atama önerisi) | Yeni |
| 7 İş Yükü + Simülasyon | `/controls/planning/workload` (Analiz + Alternatif senaryolar sekmesi) | Yeni |
| 8 Organizasyon | `/controls/planning/organization` (GMY › Direktörlük › Birim) | Yeni (mevcut org modeli) |
| 9 Portföy + Otomasyon + Optimizasyon | `/controls/planning/portfolio` (3 sekme) | Yeni |
| 10 Risk ve Mevzuat | `/controls/planning/matrix` (mevcut `ControlRiskMapping` + `ControlRegulation`; düzenleme mevcut Kontrol-Risk Eşleştirme'de) | Yeni görünüm, mevcut veri |
| 14 Yıllar Arası | `/controls/planning/compare` (kalıcı kimlik; onaylı yıllar donmuş veriyle) | Yeni |
| 15 Import/Export | `/controls/planning/import-export` (6 adımlı sihirbaz, geçmiş, şablonlar, raporlar) | Yeni; mevcut sahte import yerine gerçek backend |
| 16 Parametre | `/controls/planning/parameters` (parametre grupları, tatiller, planlama yılları, birimler) | Yeni |
| 17 Rehber + Veri Sözlüğü | `/controls/planning-guide` (control:view ile okunur) | Yeni |
| — Dönem Kontrolleri, Kontrol Testi, Kontrol-Risk Eşleştirme | Aynen korundu; menüde "Operasyon" grubu | Değişmedi |

Menü (Kontrol Yönetimi): **Planlama** (Ana Sayfa, Envanter, Yıllık Plan, Takvim) · **Kapasite ve Analiz** (7 ekran) · **Operasyon** (Dönem Kontrolleri, Kontrol Testi, Eşleştirme) · **Veri Yönetimi** (Import/Export, Parametre, Rehber). Tüm planlama ekranları ortak yıl seçicisini (URL `?year=` + tarayıcı tercihi) ve veri kaynağı seçimini (etkin plan / uygulanan / son onaylı revizyon) paylaşır.

## 3. Veri modeli değişiklikleri (migration `20261205100000_btik_planning`, yalnız ekleme)

- **Yeni tablolar:** `ControlVersion`, `OrgUnit`, `ControlOptimizationGroup`, `PlanningYear`, `PlanningParameter`, `Holiday`, `PlanningTeamMember`, `AnnualPlanRevision`, `PlanningImportJob`, `PlanningScenario`.
- **Control (+19 nullable):** areaCode, subAreaCode, kindCode, methodCode, priorityCode, technicalDepth, prep/exec/eval/secondReviewHours, secondReviewRequired, automationPotential/Type/Detail, orgUnitId, optimizationGroupId, validFrom, validTo, planningNote.
- **ControlYearScope / AnnualPlanDraftItem (+10 nullable):** yıla özel derinlik, 4 süre, ikinci kontrolcü ihtiyacı, öncelik, planlanan başlangıç/bitiş, not; ScopeYear'a ayrıca `attributesSnapshot` (uygulama anındaki sınıflandırma/org/ilişkiler).
- **Enum:** ControlFrequency += BIMONTHLY, FOUR_MONTHLY; ControlNature += CORRECTIVE; AnnualPlanDraftStatus += IN_REVIEW (`ADD VALUE IF NOT EXISTS`).
- **Veri geçişi:** mevcut her kontrol için güncel sürümün birebir kopyası tek `ControlVersion` satırı; planlama alanlarına **değer uydurulmaz** (eksik veri raporu).

## 4. Migration ve rollback planı

1. Canlı öncesi: `pg_dump` yedeği (zorunlu).
2. `npx prisma migrate deploy` (yalnız bu migration bekliyor olmalı; `migrate status` ile doğrula).
3. Rollback: uygulamayı önceki sürüme al → `down.sql` (aynı klasör) → `_prisma_migrations` satırını sil. Enum değerleri PostgreSQL'de kaldırılamaz; `down.sql` başındaki kontrol sorguları 0 dönmeli (yeni değer kullanan kayıt varsa önce eski değerlere çevrilmeli — ör. CORRECTIVE).
4. **Test edildi (izole kopya):** rollback sonrası 160 kontrol / 128 dönem kontrolü / 384 test / 20 bulgu / 73 risk eşleştirmesi / 450 denetim kaydı aynı; yeni tablo/kolon yok; migration tekrar uygulandı (idempotent enum eklemeleri), backfill 160 sürüm satırı.
5. Not: rollback, rollback'ten önce oluşan sürüm geçmişi, parametre setleri, ekip profilleri, tatiller ve revizyon snapshot'larını siler (yeni tablolar). Gerekirse önce bu tablolar ayrıca yedeklenmeli.

## 5. API (yeni / değişen)

`controls/planning/*` — `@Roles(SYSTEM_ADMIN, RISK_CONTROL_MANAGER)` + `control:*` (Yıllık Plan ile aynı):
- `GET years` · `POST years` · `PATCH years/:year` (arşivle/çıkar)
- `GET years/:year/params` · `GET years/:year/params/usage` · `POST years/:year/params` · `PATCH params/:id` · `DELETE params/:id`
- `GET years/:year/holidays` · `POST holidays` · `PATCH holidays/:id` · `DELETE holidays/:id`
- `GET years/:year/team` · `PUT years/:year/team` · `DELETE team/:id`
- `GET|POST org-units` · `PATCH org-units/:id` · `GET|POST opt-groups` · `PATCH opt-groups/:id`
- `GET :year/analysis?mode=plan|actual|approved` (tüm ekranların ortak kaynağı) · `GET compare?years=` · `POST :year/scenario` · `GET|POST :year/scenarios` · `DELETE scenarios/:id` · `POST :year/suggest-months` · `POST :year/suggest-assignments`
- `POST import` (dryRun önizleme / uygulama) · `GET import/jobs[/:id]` · `GET export/inventory` · `GET :year/template-reference`

`controls/planning-guide/*` — `control:view`: `GET dictionary`, `GET options` (kontrol formu seçenekleri).
Mevcut uçlara eklenenler: `POST controls/annual-plan/:year/review`, `GET controls/annual-plan/:year/revisions`, `GET controls/:id/versions`, `POST controls/:id/copy`, `PATCH controls/:id/passivate` (opsiyonel `validTo`, `reason`); `POST/PUT controls` planlama alanlarını kabul eder; taslak kalem DTO'su yıla özel planlama alanlarını kabul eder.
Her yazma: DTO doğrulama, FK/kod doğrulaması, aynı transaction'da `AuditLog` (PLANNING_*, HOLIDAY_*, ORG_UNIT_*, OPT_GROUP_*, PLANNING_IMPORT[_FAILED], ANNUAL_PLAN_REVIEW/IMPORT, SCOPE_PLANNING_CHANGE…).

## 6. Yıl geçişi ve kontrol versiyonlama

- **Kalıcı kimlik:** `Control.id` / `controlId` (BTK.XXXX) yıllardan bağımsız; yıllık plan kaydı `ControlYearScope` (kontrol + yıl, kodu `YYYY.BTK.XXXX`).
- **Etkin değer önceliği (tek kural):** taslak kalemi > uygulanmış kapsam > kapsamın donmuş snapshot'ı > ana kontrol. Uygulanmış yıllar envanter değişikliklerinden etkilenmez; taslak yıllar güncel envanteri izler.
- **Kontrol değişikliği seçenekleri:** (a) yalnız envanter + taslak/gelecek yıllar (varsayılan, otomatik), (b) taslak yılda yıla özel değer (Yıllık Plan), (c) geçerlilik tarihiyle ileriye dönük, (d) onaylı/uygulanmış yıl için açık "Yeni sürümü uygula" (mevcut sürüm etkisi akışı; snapshot da yenilenir). Her değişiklik `ControlVersion` satırı + değişen alan listesi + gerekçe.
- **Yeni yıl:** yıl oluştur (parametre + ekip kopyası) → tatilleri gir → Yıllık Plan "önceki yıldan kopyala" → farkları incele → dağıt/ata → İncelemede → Onay Bekliyor → Onaylandı (revizyon snapshot'ı) → Uygula (görevler; mükerrer yok, tamamlananlar korunur).
- **Revizyon:** uygulanmış planın taslağı düzenlenince durum Taslak'a döner (Revize Ediliyor etiketi), yeniden onay gerekir; önceki revizyon `SUPERSEDED` olarak saklanır.

## 7. Veri akışı ve hesaplama

DB → `PlanningService.loadInput(year, mode)` → `planning-calc.ts` (saf, deterministik; HTML `calc.js`'in TS karşılığı) → `GET analysis` → tüm ekranlar. Frontend hesap yapmaz (yalnız görüntüleme ve ön izleme için backend'in döndürdüğü değerleri biçimler). Simülasyon, dengeli dağıtım ve atama önerileri de aynı motoru kullanır; import etkisi, gerçek yazma yolunun geri alınan bir transaction içinde çalıştırılmasıyla hesaplanır. Formüller: Rehber › Kapasite / Periyot / Gösterge bölümleri.

## 8. Import / Export şablonları

Şablon sayfaları: `01 – Kontrol Girişi`, `02 – Kullanım Rehberi`, `03 – Geçerli Parametreler` (yılın kodları, direktörlük/birim, ekip e-postaları), `04 – Örnek Kayıtlar`, `05 – Mevzuat ve Risk Eşleştirme`, `06 – Şablon Bilgileri` (sürüm `1.0-GRC`). İşlemler: EKLE / GÜNCELLE / PASİF ET / AKTİF ET. Yıllık plan şablonu kontrolcüleri e-posta ile alır. Dışa aktarımlar: boş şablonlar, yeniden yüklenebilir envanter ve yıllık plan, takvim, çok sayfalı analiz/matris raporu, veri sözlüğü. Güvenlik: yalnız .xlsx + ZIP imzası, boyut/satır sınırı (SYS parametresi), formül reddi (tarayıcı + sunucu), formül enjeksiyonu kaçışı.

## 9. Test sonuçları

| Kapsam | Sonuç |
|---|---|
| Hesap motoru — kaynak Excel mutabakatı (2.007 uyg., 4.839,6 s, 5.913,6 s kapasite, 12 ay, 6 kişi, otomasyon, senaryolar, mevzuat, 2026) + elle hesaplanmış takvim/sıklık vakaları | **21/21 başarılı** |
| DB → API uçtan uca 2027 (seed: HTML 2027 planı, gerçek servislerle yüklendi) | Excel ile birebir aynı |
| 24 iş senaryosu (`test/btik-planning-scenarios.e2e-spec.ts`, bağımsız Python/datetime beklenen değerleri; 2028 artık yıl + tatiller) | **24/24 başarılı** (20 test vakası) |
| Backend birim testleri (tümü) | 716 başarılı, 2 atlanan (önceden), 0 başarısız |
| Backend e2e regresyon (tümü, izole `grc_test_db`) | 343 başarılı, 5 atlanan (önceden), 0 başarısız |
| Frontend jest | 95 başarılı, **2 başarısız: Login Page** — ana dalda da başarısız (bu çalışmadan bağımsız, önceden mevcut) |
| Frontend tip kontrolü / lint (değişen dosyalar) | 0 hata (yalnız mevcut `any` uyarıları) |
| Migration ileri + rollback + yeniden uygulama (izole kopya) | Başarılı |
| Tarayıcı (izole stack): Dashboard, Takvim, Ekip, Import (formül reddi + geçerli dosya önizleme/onay/rapor), Yıllık Plan (İncelemede adımı, revizyon listesi) | Başarılı |

Senaryo özetleri (e2e çıktısı): S1 eski kayıt kayıpsız, planlama alanı uydurulmadı · S2 sürüm 1 + denetim izi · S3 2029 yılı (parametre + 6 ekip profili) kopyalandı, 2028 6 kapsam/71 görev aynı · S4 3 aylık→aylık: 12 × 6,3 s, 2028 4 × 9,9 s korundu · S5 Temmuz başlangıçlı aylık: 6 tekrar · S6 pasife alma (bitiş 30.06.2029): 2028 görevleri aynı, 2029 Temmuz sonrası yok · S7 6 kişi 5.992,8 s · S8 izin 30 gün: −44 s · S9 TEAM_OVER/MONTH_OVER/STAFF_OVER uyarıları · S10 Excel 2 yeni kontrol (önizleme yazmadı) · S11 3 hatalı satır, tümü-ya-hiçbiri yazmadı · S12 tekrar yükleme mükerrer üretmedi · S13 mevzuat+risk eşleştirmesi matrise yansıdı · S14 eklenen/çıkarılan/periyodu değişen doğru · S15 İncelemede düzenleme 409, gönderen/AUDITOR onayı 403, onaylı yılın parametresi 400 · S16 revizyon 1 SUPERSEDED korundu · S17 dağıtım deterministik, mükerrer dönem yok · S18 görev–bulgu ilişkisi korundu, atanan kontrolcü görevi başlattı · S19 AUDITOR parametre/tatil yazamadı, kapasite okuyamadı · S20 derinlik parametresi 2029'a yansıdı · S21 Şubat 29 gün, 252 net gün, 30 Kasım tatili → görev 29 Kasım · S22 2028 onaylı toplamlar değişmedi · S23 onaylı Şubat görevi + bulgu korundu, bekleyenler kapsam dışı, yeni aylar eklendi · S24 yapay hata: transaction geri alındı, iş FAILED.

## 10. Tespit edilen ve giderilen hatalar

1. Karşılaştırma ucunda yıl listesi sayıya çevrilmiyordu (400) → DTO dönüşümü düzeltildi.
2. Import gövdesindeki satır nesneleri global örtük dönüşümde boşalıyordu → ham değer korunuyor (senaryo ve simülasyon DTO'larında da).
3. Taslakta olup kapsamı olmayan pasif kontrol analizden düşüyordu → sorguya taslak kalemleri eklendi.
4. Envanter importunun planlama etkisi içinde bulunulan yıla göre hesaplanıyordu → seçili yıl gönderiliyor.
5. Önizlemede direktörlük/parametre kimlikleri ham görünüyordu → okunur ad gösteriliyor.
6. (Mevcut davranış) Onay bekleyen/onaylı plana kalem kaydı sessizce taslağa döndürüyordu → artık 409 (toplu işlemle aynı kural).
7. Rollback sonrası migration yeniden uygulanamıyordu (enum) → `ADD VALUE IF NOT EXISTS`.

## 11. Açık konular ve teknik kısıtlar

- Dönemsel kontroller "ilk uygulama ayı + eşit aralık" modelindedir (mevcut görev motoru). HTML'deki pencere başına serbest ay seçimi desteklenmez; seed verisinin tamamı bu modele uyuyor.
- Haftalık görev günü varsayılanı Cuma (mevcut görev motoru); HTML Pazartesi. `SYS.HAFTA_GUN` parametresi hesapta kullanılır, görev üretimi Cuma'da kalır.
- Uygulanmış kapsamda yalnız geçerlilik/süre değişikliği mevcut bekleyen görevleri iptal etmez (sonraki üretimde etkili); kapsamdan çıkarma veya periyot değişikliği ile yönetilir.
- Taslakta bir yıla özel değeri "boşaltmak" (envanter varsayılanına dönmek) için ayrı işlem yok (null = değişiklik yok).
- Kullanıcı devri: taslak plan atamaları devir kategorilerinde değil (önceden de böyleydi); izole ortamda silinen KTR-01 örneğinde planlama kapasiteyi doğru 0'a indirdi ama taslak atamaları silinen kişide kaldı.
- Planlama ekranları SYSTEM_ADMIN / RISK_CONTROL_MANAGER'a açık (kişi bazlı kapasite KVKK); AUDITOR yalnız Rehber'i görür. Gerekirse ayrı bir okuma izni tanımlanabilir.
- Excel çıktıları grafik içermez (ExcelJS). Frontend jest'teki 2 Login testi önceden başarısız.
- Frontend lint'te yeni dosyalarda `any` uyarıları var (repo genelindeki seviyede).

## 12. Test ortamı

- Kod: worktree `/Users/burak/rmic_1/.claude/worktrees/kontrol-planlama`, dal `feat/kontrol-planlama-platformu` (taban `feat/kullanici-devir-rol-tutarlilik` @ 0286a75). Commit yapılmadı.
- DB: test konteyneri `rmic_1-postgres-test-1` (127.0.0.1:55432) → `grc_planlama` (uygulama), `grc_test_db` (e2e). Canlı `grc_db`'ye dokunulmadı.
- Sunucular (`.claude/launch.json`'a eklenen "Planlama Backend" :3007 ve "Planlama Frontend" :3008 — commit edilmeyecek). Giriş: `burak@rmic.com` / `mgr1@rmic.com` (izole seed test parolası). Ekip: `ktr-0X@btik.test`.
- Test verisi: `backend/scripts/btik/seed-planning-demo.ts` (HTML seed'inden, gerçek servislerle; yalnız izole DB adlarında çalışır). 2026 planı onaylı/uygulanmış, 2027 taslak.
- Frontend derlemesi: `frontend/.next-planlama` (~disk; inceleme bitince silinebilir).

## 13. Canlıya geçiş öncesi yapılacaklar (açık onay gerektirir)

1. Kod incelemesi ve commit/PR (dal `feat/kontrol-planlama-platformu`; #42 yığını üzerine).
2. `grc_db` tam yedeği (`pg_dump`) ve geri yükleme provası.
3. Canlıda `prisma migrate deploy` (yalnız `20261205100000_btik_planning`) ve doğrulama sorguları (kontrol/test/bulgu sayıları, sürüm satırı = kontrol sayısı).
4. İlk planlama yılı için parametre seti: varsayılanlar + kurum sınıflandırmaları (ALAN/ALTALAN/YÖNTEM/UZMANLIK) — Parametre Yönetimi veya HTML seed'inden kontrollü aktarım (ayrı onay).
5. 2027 resmî tatilleri, ekip kapasite profilleri, mevcut kontrollerin planlama nitelikleri (Excel envanter dışa aktar → doldur → içe aktar).
6. Kullanıcı devri kategorilerine taslak plan atamalarının eklenmesi (öneri).
7. Kullanıcı kabul testi: planlama ekipleriyle 2027 taslağı üzerinde.
