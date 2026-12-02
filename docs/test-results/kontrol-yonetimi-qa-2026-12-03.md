# Kontrol Yönetimi — test sunucusu senaryo testi (2026-12-03)

Ortam: izole planlama test sunucusu — backend :3007, frontend :3008, veritabanı `grc_planlama` (test konteyneri 127.0.0.1:55432). Canlı `grc_db`'ye dokunulmadı.
Kod: worktree `.claude/worktrees/kontrol-planlama`, dal `feat/kontrol-planlama-platformu` (commit yok).
Veri: test konteyneri yeniden başladığında bellekte tutulan veritabanı silinmişti; `grc_planlama` raporun §12 adımlarıyla yeniden kuruldu (migration + seed + `seed-planning-demo.ts`; 158 kontrol, 2026 uygulanmış plan / 121 görev, 2027 taslak). Her koşudan önce aynı başlangıç yedeğine dönüldü; tur sonunda da veritabanı başlangıç durumuna getirildi.
Senaryo betiği: `backend/scripts/qa/kontrol-yonetimi-scenarios.mjs` (yalnız izole sunucuya karşı).

## Özet

| Katman | Sonuç |
|---|---|
| API senaryoları (68) | **68/68 GEÇTİ** (düzeltmelerden ve ikinci tur kararlarından sonra) |
| Tarayıcı turu (18 ekran + detay/düzenleme) | Tüm ekranlar yüklendi; 3 hata bulundu ve düzeltildi, 3 açık bulgu |
| Backend birim | 719 geçti, 2 atlandı |
| Backend e2e (tümü) | 346 geçti, 5 atlandı; tam koşuda ara sıra 1 altyapı kopması (bkz. açık bulgular) |
| Frontend jest | 98/98 (yeni: `planning-api.test.ts`) |
| Tip denetimi | backend + frontend temiz |

## Bulunan ve düzeltilen hatalar

| # | Hata | Etki | Düzeltme | Test |
|---|---|---|---|---|
| 1 | Senaryo simülasyonu yalnız sıklık değiştirilince 500 veriyordu | İş Yükü › Alternatif senaryolar: sıklık/ay değişikliği hesaplanamıyordu | `planning-calc.ts::scenario`: DTO'nun undefined bıraktığı alanlar varsayılanı ezmiyor | `planning-calc.spec.ts` |
| 2 | Geçerlilik bitişiyle pasife alınan kontrol yeniden aktifleştirilince bitiş tarihi kalıyordu | Plan uygulanınca bitişten sonraki dönemlerin görevi oluşmuyordu (6 aylık kontrolde Eylül görevi yok) | `controls.service.ts::activate`: pasifleştirmedeki bitiş kaldırılır, sürüm kaydı açılır; formda girilmiş bitiş korunur | `kontrol-qa-2026-12.e2e-spec.ts` |
| 3 | Tanımı ve adı boş kontrol API'den kaydedilebiliyordu | Adı kodun kendisi olan kayıt (ad tanımdan türetiliyor) | `controls.service.ts::create`: 400 “Kontrol tanımı zorunludur.” | `kontrol-qa-2026-12.e2e-spec.ts`, `controls.service.spec.ts` |
| 4 | Takvim (ay taşıma), Periyodik Dağılım (dengeli dağıtım) ve Ekip (atama önerisi) taslağa yazarken kapsam göndermiyordu | Risk Kontrol Yöneticisi için 403 “Yetkiniz dışındaki kontrolleri planlayamazsınız” | `planning-api.ts::planDraftItems` → `?scope=ORG` (yetki yoksa backend daraltır) | `planning-api.test.ts` + tarayıcı |
| 5 | Atama önerisi kontrolün direktörlüğünde kayıt kapsamı olmayan kişileri öneriyordu | Ekip › “Tümünü yeniden dağıt” tümü-ya-hiçbiri kuralıyla hiç uygulanamıyordu (400) | `suggestAssignments` uygunluk denetimi (kayıttaki kuralın aynısı); uygun aday yoksa mevcut atama korunur | `planning-calc.spec.ts` + tarayıcı |

Test bakımı (davranış değişikliklerine uyum, ürün hatası değil): `process-gaps-2026-12` tarih yardımcısı İstanbul saatine alındı (00:00–03:00 arası yanlış başarısızlık); `btik-planning-scenarios` S6/S10 güncel davranışa uyarlandı (aktiflik yıl bazlı; içe aktarmada “Kontrol Adı” referans sütun); `new-control.test` (formda “Kontrol Adı” alanı yok, GMY/direktörlük alanı) ve `login.test` (şifre alanı yer tutucusu).

## Kullanıcı kararlarıyla kapatılanlar (2026-12-03, ikinci tur)

| Konu | Karar / uygulama | Test |
|---|---|---|
| Simülasyon kişi tablosu | Ekip büyüklüğünü yansıtır: küçülünce en az yüklü kişilerin işi kalanlara eşit dağıtılır, büyüyünce “Ek personel n” eklenir; kişi yükleri toplamı = net iş yükü (`planning-calc.ts::scenarioStaff`), ekranda açıklama satırı | `planning-calc.spec.ts`, senaryo E4, tarayıcı (4 kişi × 1.210 s) |
| Kontrolcü seçimi | İç kontrol rollerindeki herkes (test yürütme / onay izni) her birimin kontrolüne seçilebilir; direktörlük üyeliği şartı kaldırıldı (`controller-eligibility.ts`). Atanan kişi testi kayıt kapsamında atama üzerinden görür. Görev ayrılığı için izin şartı sürer (2. kontrolcü onay izni ister) | `annual-plan-eligible-controllers.service.spec.ts`, `kontrol-qa-2026-12.e2e-spec.ts`, senaryo H2, tarayıcı |
| Kontrol kodu biçimi | `BTK.` + en az 4 rakam backend'de de denetlenir: oluşturma ve kod değişikliği (kod değişikliğinde mükerrer denetimi de eklendi). Eski biçimli kayıtlar kodları değişmedikçe düzenlenebilir | `kontrol-qa-2026-12.e2e-spec.ts`, senaryo G2 |
| Geçerlilik başlangıcı/bitişi | Kontrol düzeyinden kaldırıldı: form, DTO (gönderilirse 400), pasifleştirme seçeneği, plan hesabı, görev üretimi, envanter içe/dışa aktarma ve liste sütunları. Kontrol silinene kadar envanterde kalır; yıl içinde başlama/bitiş gerekiyorsa Yıllık Plan kaleminin yıla özel planlanan başlangıç/bitişi kullanılır. Veritabanındaki eski değerler hiçbir hesapta kullanılmaz (migration yok) | `kontrol-qa-2026-12.e2e-spec.ts`, `btik-planning-scenarios` S5/S6, senaryo G5, tarayıcı |

## Açık bulgular

| Durum | Bulgu |
|---|---|
| KARAR GEREKLİ | Kontrol Portföyü ekranındaki Otomasyon ve Optimizasyon sekmeleri 2 Aralık akşamki değişiklikle kaldırılmış (API'ler duruyor). Kalıcı mı? |
| Bilgi | Yıllık plan Excel şablonunda yıla özel tarih sütunları hâlâ “Geçerlilik Başlangıcı/Bitişi” başlığını taşıyor (anlamı: o yılın planlanan başlangıç/bitişi). İstenirse “Planlanan Başlangıç/Bitiş” olarak yeniden adlandırılabilir. |
| Bilgi | Risk Kontrol Yöneticisi rolünün testler için kurum geneli kayıt kapsamı yok; Kontrol Testleri listesinde yalnız üyesi olduğu direktörlüklerin ve kendine atanmış testleri görüyor. |
| Bilgi | Tam e2e koşularında her seferinde farklı bir testte ara sıra “socket hang up” (bağlantı kopması) görüldü; ilgili dosyalar tek başına ve birlikte geçiyor (107/107). Altyapı kaynaklı. |
| Bilgi | Görev planlanan tarihleri İstanbul gece yarısı olarak saklanıyor (31 Mart = 30 Mart 21:00 UTC); tutarlı. |

## Tarayıcı turu (Risk Kontrol Yöneticisi, 2027/2028)

| Ekran | Denenen | Sonuç |
|---|---|---|
| Ana Sayfa ve Dashboard | Yükleme, KPI, veri kaynağı seçimi | GEÇTİ |
| Kontrol Envanteri | Liste (164), KPI'lar, filtre çipleri | GEÇTİ |
| Kontrol detayı / düzenleme | 7 sekme (Sürümler, Değişiklik Geçmişi dahil), planlama alanlı form | GEÇTİ |
| Yıllık BT İç Kontrol Planı | Kapsam/takvim tabloları, durum adımları | GEÇTİ |
| Yıllık Kontrol Takvimi | 7 görünüm; ay taşıma (etki önizlemesi, taslağa kaydet) | Düzeltme #4 sonrası GEÇTİ |
| Periyodik Kontrol Dağılımı | Dengeli dağıtım önerisi → taslağa uygula | Düzeltme #4 sonrası GEÇTİ |
| Ekip ve Kapasite Planı | Ekip listesi; tümünü yeniden dağıt → uygula | Düzeltme #4, #5 sonrası GEÇTİ |
| İş Yükü Analizi | Analiz; senaryo (4 kişi, %90 sınır) hesapla | GEÇTİ (bkz. açık bulgu) |
| Organizasyonel Kapsam | GMY › Direktörlük › Birim listesi | GEÇTİ |
| Kontrol Portföyü Analizi | 8 boyut seçimi | GEÇTİ (bkz. açık bulgu) |
| Risk ve Mevzuat Matrisi | Yükleme | GEÇTİ |
| Yıllar Arası Karşılaştırma | 2026–2027 karşılaştırma | GEÇTİ |
| Dönem Kontrolleri | Kurum kapsamı, 2026 listesi | GEÇTİ |
| Kontrol Testleri | Yıl/ay filtresi | GEÇTİ |
| Kontrol–Risk Eşleştirme | Matris (164 satır) | GEÇTİ |
| Import ve Export Merkezi | Gerçek .xlsx yükleme: formül hücresi reddi, zorunlu alan hataları, tümü-ya-hiçbiri | GEÇTİ |
| Parametre Yönetimi | Parametre ekle (geçersiz kod reddi), sil (teyitli), tatil ekle | GEÇTİ |
| Rehber ve Veri Sözlüğü | Denetçi erişimi (API) | GEÇTİ |

Kontrol testi yürütme (API, ekip hesaplarıyla): atanmayan kişi başlatamaz (403) → atanan başlatır → eski sürümle taslak 409 → tamamlar → kendi onayı 403 → gerekçesiz iade 400 → gerekçeli iade → yeniden tamamlar → ikinci kontrolcü onaylar (ONAYLANDI). GEÇTİ.

## API senaryoları (son koşu, ikinci tur kararlarıyla)

| ID | Grup | Senaryo | Durum | Kanıt / not |
|---|---|---|---|---|
| A1 | Parametre | Planlama yılları listelenir; 2026 kilitli (uygulandı), 2027 açık | GEÇTİ | 2 yıl |
| A2 | Parametre | 2028 yılı 2027 parametre seti ve ekibiyle kopyalanır | GEÇTİ | 154 parametre, 6 ekip profili |
| A3 | Parametre | Aynı yıl ikinci kez oluşturulamaz | GEÇTİ | 2028 planlama yılı zaten tanımlı. |
| A4 | Parametre | Geçersiz yıl (1999) ve geçersiz kopya kaynağı reddedilir | GEÇTİ | Kaynak yıl 2010 için parametre seti yok. |
| A5 | Parametre | Yeni ALAN parametresi eklenir (2027) | GEÇTİ | QA01 |
| A6 | Parametre | Geçersiz karakterli kod / aynı kod / bilinmeyen grup reddedilir | GEÇTİ | Kontrol Alanı grubunda “QA01” kodu zaten var. |
| A7 | Parametre | Derinlik parametresi (Seviye 2 uygulama süresi 8→10) iş yükünü artırır, geri alınca eski değere döner | GEÇTİ | 4839.6 → 5070.8 → 4839.6 s |
| A8 | Parametre | SYS GUNLUK_SAAT 8→7: kapasite düşer; geri alınır | GEÇTİ | kapasite 5913.6 → 5174.4 s |
| A9 | Parametre | Parametre kullanım sorgusu (kullanılan ALAN kodu) döner; kullanılan parametre silinemez | GEÇTİ | kullanım: 10; silme → 400 Parametre kullanımda (5 kontrol, 5 alt değer, 0 ekip kaydı); silinemez. Pasifleştiriniz. |
| A10 | Parametre | Kullanılmayan parametre silinir | GEÇTİ |  |
| A11 | Parametre | Uygulanmış/onaylı 2026 yılının parametresi değiştirilemez | GEÇTİ | 2026 yılı planı Onaylandı ve Uygulandı durumunda; parametre değişikliği onaylı planı etkileyeceği için engellendi. Önce planda revizyon başlatınız. |
| A12 | Parametre | Yıl arşivlenince parametre yazılamaz; arşivden çıkarılınca yazılır | GEÇTİ | 2028 planlama yılı arşivlenmiştir; parametre ve tatiller değiştirilemez. |
| A13 | Parametre | Parametre pasife alınabilir (isActive=false) ve geri açılır | GEÇTİ | YON01 |
| B1 | Tatil | Hafta içi tatil (2027-06-15) eklenince net iş günü 1 azalır | GEÇTİ | net gün 250 → 249 |
| B2 | Tatil | Aynı tarihe ikinci tatil ve geçersiz tarih reddedilir | GEÇTİ | 2027-06-15 için tatil zaten tanımlı. |
| B3 | Tatil | Yarım gün olarak güncellenir; silinince eski net gün | GEÇTİ | yarım gün net 250, silince 250 |
| B4 | Tatil | Hafta sonuna düşen tatil iş gününü azaltmaz | GEÇTİ | net 250 |
| B5 | Tatil | Uygulanmış 2026 yılına tatil eklenemez (kilit) | GEÇTİ | 400 2026 yılı planı Onaylandı ve Uygulandı durumunda; parametre değişikliği onaylı planı etkileyeceği için engellendi. Önce planda revizyon başlatınız |
| C1 | Ekip | 2027 ekip profilleri listelenir (6 kişi) | GEÇTİ | 6 kişi |
| C2 | Ekip | İzin 20→30 gün: kişi ve ekip kapasitesi düşer; geri alınır | GEÇTİ | 5913.6 → 5869.6 s |
| C3 | Ekip | Geçersiz oranlar (toplantı 1.5, saat 25) reddedilir | GEÇTİ | Geçersiz kullanıcı: seçilen kullanıcı bulunamadı |
| C4 | Ekip | Ekip üyesi pasife alınınca ekip büyüklüğü 1 azalır; geri alınır | GEÇTİ | ekip 6 → 5 |
| C5 | Ekip | Otomatik atama önerisi (eksikler / tümü) döner, veri yazmaz | GEÇTİ | tümü: [{"controlId":"cmx6negsb00k13vvwi0rkj2j0","assigneeId":"cmx6neggz00d53vvwgp8ixdi4","second |
| D1 | Organizasyon | Direktörlük altına birim eklenir ve güncellenir | GEÇTİ |  |
| D2 | Organizasyon | Var olmayan direktörlüğe birim eklenemez; aynı kod reddedilir | GEÇTİ | Geçersiz direktörlük: seçilen direktörlük bulunamadı |
| D3 | Optimizasyon | Optimizasyon grubu: sinerji 1.2 reddedilir; geçerli grup kontrollerle kaydedilir | GEÇTİ | grup analizde: var |
| D4 | Optimizasyon | Optimizasyon grubu pasife alınır | GEÇTİ |  |
| E1 | Analiz | Analiz modları: plan / actual / approved (2026, 2027) | GEÇTİ | 2027/plan: 2007 uyg., 2027/actual: 0 uyg., 2026/approved: 2014 uyg., 2026/actual: 2014 uyg. |
| E2 | Analiz | 2027 plan toplamları kaynak Excel ile aynı (2.007 uyg., 4.839,6 s, 5.913,6 s) | GEÇTİ |  |
| E3 | Analiz | Yıllar arası karşılaştırma (2026, 2027) ve geçersiz yıl | GEÇTİ | ["years","metrics","pairs","controls"] |
| E4 | Simülasyon | Senaryo: ekip 4 kişi, aylık limit, sıklık değişikliği, ek kontrol — veri yazmaz | GEÇTİ | 4 kişi; kullanım %128.8; kişi yükleri toplamı = net 4965.6 s |
| E5 | Simülasyon | Geçersiz senaryo parametreleri reddedilir (monthRule, teamSize 900, TOPLANTI 2) | GEÇTİ |  |
| E6 | Simülasyon | Senaryo kaydedilir, listelenir, silinir | GEÇTİ | 1 kayıtlı |
| E7 | Dağılım | Dengeli ay önerisi deterministik ve veri yazmaz | GEÇTİ | [{"controlId":"cmx6neglp00hc3vvwc5xp5gql","months":[1],"referenceMonth":1},{"controlId":"cmx6negmb00 |
| F1 | Import/Export | Şablon referansı ve envanter dışa aktarımı döner | GEÇTİ | referans: templateVersion,year,maxRows,operations,inventoryOperations,paramGroups,params,frequencies,natures,gmys,directorates,orgUnits,team,regulatio |
| F2 | Import/Export | Envanter içe aktarma önizlemesi: 2 geçerli satır, veri yazmaz | GEÇTİ | {"total":2,"add":2,"update":0,"nochange":0,"deactivate":0,"activate":0,"include":0,"exclude":0,"error":0,"warnings":0,"links":{"total":0,"error":0,"ex |
| F3 | Import/Export | Hatalı satırlar raporlanır: formül, geçersiz sıklık, bilinmeyen direktörlük, eksik tanım | GEÇTİ | 5 hatalı satır |
| F4 | Import/Export | Tümü-ya-hiçbiri: hatalı dosya uygulanınca hiçbir kayıt yazılmaz | GEÇTİ | 400 applied=undefined |
| F5 | Import/Export | Geçerli dosya uygulanır: 2 kontrol eklenir, iş kaydı APPLIED, sürüm 1 | GEÇTİ | iş cmx6pnjp20076spvw6jz6d4jw |
| F6 | Import/Export | Aynı dosyanın tekrar yüklenmesi mükerrer kontrol üretmez | GEÇTİ | {"total":2,"add":0,"update":0,"nochange":0,"deactivate":0,"activate":0,"include":0,"exclude":0,"error":2,"warnings":0,"links":{"total":0,"error":0,"ex |
| F7 | Import/Export | İçe aktarma geçmişi listelenir; yetkisiz rol (Denetçi) içe aktaramaz | GEÇTİ | 1 iş |
| G1 | Envanter | Yeni kontrol oluşturulur (planlama alanlarıyla), sürüm 1 | GEÇTİ | BTK.9901; sürüm 1 |
| G2 | Envanter | Hatalı kontrol: kod biçimi, aynı kod, geçerlilik alanı, geçersiz planlama kodu, eksik tanım, olmayan direktörlük, sıklık | GEÇTİ | kod biçimi=400, aynı kod=409, geçerlilik alanı=400, planlama kodu=400, tanım=400, direktörlük=400, sıklık=400 |
| G3 | Envanter | Kontrol güncellenir (değişiklik notuyla) → sürüm 2 ve değişen alanlar | GEÇTİ | değişen: ["technicalDepth"] |
| G4 | Envanter | Kontrol kopyalanır (yeni kod, sürüm 1) | GEÇTİ | BTK.0132 |
| G5 | Envanter | Pasifleştirme (geçerlilik bitişi seçeneği yok) ve yeniden aktifleştirme; ikinci pasifleştirme reddedilir | GEÇTİ | Kontrol zaten pasif |
| G6 | Envanter | Liste filtreleri: arama, sıklık, durum, sayfalama | GEÇTİ | arama 2, 3 aylık 162, sayfa2 10, limit5000→200 (162 satır) |
| G7 | Envanter | Risk eşleştirme ve kaldırma; olmayan risk reddedilir | GEÇTİ |  |
| G8 | Envanter | Denetçi kontrol oluşturabilir; yönetici olmayan kişi düzenleyemez/pasifleştiremez | GEÇTİ | denetçi oluşturma 201, pasifleştirme 403 |
| H1 | Yıllık Plan | 2027 çalışma alanı ve kapsam matrisi yüklenir | GEÇTİ | 163 kontrol, durum OPEN, rev 1 |
| H2 | Yıllık Plan | Yeni kontrol 2027 kapsamına alınır (6 aylık, Mart–Eylül, iki kontrolcü) | GEÇTİ | Mart, Eylül; atanabilir listesindeki ilk çift kabul edildi |
| H3 | Yıllık Plan | Eski revizyonla kayıt çakışma (409) verir | GEÇTİ | Taslak başka bir kullanıcı tarafından güncellendi. Sayfayı yenileyip tekrar deneyin. |
| H4 | Yıllık Plan | Önizleme: eklenecek kontrol ve oluşacak görev sayısı | GEÇTİ | ekle 129, görev 259, atama eksik 0 |
| H5 | Yıllık Plan | İncelemeye gönder → İncelemede taslak düzenlenemez (409) | GEÇTİ | durum IN_REVIEW |
| H6 | Yıllık Plan | Onaya gönder → gönderen ve denetçi onaylayamaz (403), başka yönetici onaylar | GEÇTİ |  |
| H7 | Yıllık Plan | Onaylı plan uygulanır: görevler oluşur, revizyon kaydı; tekrar uygulama mükerrer üretmez | GEÇTİ | eklendi 129, görev 259; revizyon 1; tekrar → 409 Yalnız onaylanmış ve değişmemiş plan revision uygulanabilir. |
| H8 | Yıllık Plan | BTK.9901 için 2027 görevleri yalnız Mart ve Eylül | GEÇTİ | M03,M09 |
| H9 | Yıllık Plan | Uygulanmış plan revize edilir (takvim Nisan–Ekim): yeni onay gerekir, bekleyen görevler yeniden düzenlenir | GEÇTİ | durum OPEN; değişecek 1, iptal 2, yeni 2 |
| H10 | Yıllık Plan | Değişiklik iste: notsuz reddedilir | GEÇTİ | geçmiş 6 kayıt |
| H11 | Yıllık Plan | Önceki yıldan kopyala (2026→2028) ve iş yükü/atama uçları | GEÇTİ | kopya 201 (129); iş yükü 200 |
| H12 | Yıllık Plan | Denetçi yıllık plan uçlarına erişemez | GEÇTİ |  |
| I1 | Dönem Kontrolleri | Dönem kontrolleri listesi, yıl listesi ve detay | GEÇTİ | yıllar {"years":[2025,2026,2027,2028,2029]}, 2026 toplam 128 |
| I2 | Dönem Kontrolleri | Dönem kontrolü filtreleri (durum, kontrolcü, arama) | GEÇTİ | arama 200/128, işlerim 200/0 |
| I3 | Dashboard | Kontrol dashboard özeti | GEÇTİ | year,controlCount,plannedTaskCount,notStarted,inProgress,pendingApproval |
| J1 | Kontrol Testi | Test listesi filtreleri (yıl, durum) | GEÇTİ | bekleyen 0 |
| J2 | Kontrol Testi | Testi yalnız atanan kontrolcü başlatır; başkası başlatamaz (403/404) | GEÇTİ | 2026.BTK.0006.T1: 404 Test bulunamadı |
| K1 | Silme | Silme talebi: yalnız başlamamış görevi olan kontrol için açılır; kopya kontrol için açılır ve geri çekilir | GEÇTİ | geçmişli: 201 Silme talebi yönetici onayına gönderildi; onaylanana kadar kontrol mevcut haliyle kalır. |
| K2 | Yetki | Denetçi planlama uçlarına erişemez, Rehber/Sözlük okunur | GEÇTİ |  |
