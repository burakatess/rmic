# Kontrol Yönetimi — yeniden yapılandırma planı ve gereksinim takip matrisi

Tarih: 2026-12-04 · Dal: `feat/kontrol-yonetimi-revizyonu` (PR #54, birleşmedi) · Kaynak: master spec bölüm 1–17 (13. bölüm yerine 14.8 esas)

## Kullanıcı kararları (2026-12-04)

1. **Veri katmanı korunur.** Codex'in kod standardı (`BTK-0001` / `2026-BTK-0001` / `2026-BTK-0001-T1`), yıllık envanter (`ControlInventoryYear`), dönem kimlikleri (`AnnualPlanDraftOccurrence` → `ControlPlanningOccurrence` → `ControlTest`), yıl aktarımı ve migration'ları spec'e karşı denetlenip tamamlanır. **Ekranlar ve akış spec'e göre baştan kurulur.**
2. **Plan onayı test üretiminden önce.** Akış: Envanter → *Yıllık BT İç Kontrol Planını Üret* → Takvimde planla ve kaydet → onaya gönder → yönetici onayı → *Kontrol Testlerini Üret*. Onay ayrı sayfa değil, Takvim üstünde durum şeridi.
3. **Aşamalı teslim.** Her aşama sonunda test sunucusunda gösterilir. Canlıya alma tek seferde, tüm aşamalar bitince, bakım penceresinde.

## Katman eşlemesi (spec 14.8 → mevcut model)

| Spec katmanı | Mevcut model | Durum |
|---|---|---|
| 1 — Ana kontrol kimliği (`BTK-0001`) | `Control.controlId`, `control-code` sayacı, `CodeAlias` | Var |
| 2 — Yıl bazlı envanter | `ControlInventoryYear` (`definition` Json) | Var; ekranlarda yıl ayrımı eksik (Aşama 3) |
| 3 — Yıllık planlama (`2026-BTK-0001`) | Taslak: `AnnualPlanDraftItem` + `AnnualPlanDraftOccurrence`; onaylı/uygulanmış: `ControlYearScope` + `ControlPlanningOccurrence` | Var; planlama/üretim durumu kolonu yok |
| 4 — Operasyonel test (`2026-BTK-0001-T1`) | `ControlTest` (`testSequence`, `planningOccurrenceId`, `test-code:{id}:{yıl}` sayacı) | Var |

## Gereksinim takip matrisi

Durum: **Var** = spec'e uygun çalışıyor · **Kısmi** = altyapı var, ekran/kural eksik · **Yok** · Aşama = hangi teslimde kapanacak.

| # | Gereksinim (spec bölümü) | Durum | Aşama |
|---|---|---|---|
| 2 | Merkezi yıl seçimi; tüm ekranlar seçili yılla çalışır; sayfa içi ikinci yıl seçicisi olmaz | Kısmi: üst çubukta var, Yıllık Plan ve Takvim'de ayrıca 2 seçici daha var | 1–2 (Takvim, Plan), 4 (diğerleri) |
| 2.1 | Yalnız oluşturulmuş yıllar; varsayılan yıl; boş durum; backend yıl filtresi | Kısmi | 4 |
| 3 | Plan Ayarları: yıl oluştur/arşivle/kilitle, kayıt sayıları, aktarım geçmişi | Kısmi (ekran var, kapsam eksik) | 4 |
| 3.2–3.4 | Seçmeli aktarım, önizleme, koruma/eksik/güncelle seçenekleri, transaction, geçmiş | Kısmi | 4 |
| 4 | Üç aşamalı akış (Envanter → Takvim → Plan) ekranda görünür | **Yok** — eski onay sihirbazı Yıllık Plan'ın varsayılanı | 1–2 |
| 5 | Envanter yıl bazlı; Kontrol Adı ayrı kolon | Kısmi — ad kolonu yok | 3 |
| 5.1 | Oluşturma yöntemi takibi (manuel / Excel / aktarım) | Yok | 3 |
| 5.3 / 14.7 | Excel import önizleme, satır bazlı hata, yeni kod kuralları, şablon/rehber | Kısmi | 3 |
| 5.4 | *Yıllık BT İç Kontrol Planını Üret* → planlama kayıtları (test yok), idempotent, Takvim'e yönlendirme | Kısmi — kapsam penceresi açıyor | 1 |
| 6.1 | Takvim tablosu: seçim, kod, ad, tanım, direktörlük, birim, periyot, 1./2. kontrolcü, süre, 12 ay, yıllık test, planlama durumu, test üretim durumu; sabit kolonlar; genişlik ayarı | **Yok** — yalnız kod/periyot/aylar/yıllık | 1 |
| 6.2 | Gerçek sürükle-bırak (kutucuk aya), hedef vurgusu, uygun olmayan aylar, anlık iş yükü/kapasite, geri al/yinele, kaydedilmemiş değişiklik, Kaydet/İptal | Kısmi — referans ay kaydırma + "Taşı" düğmesi, anında kayıt | 1 |
| 6.3–6.4 | Periyot → test sayısı (G/H/A 12, 3A 4, 6A 2, Y 1); gerçek sıklık ayrı; periyot ihlali gösterimi; geçersiz planla üretim yok | Kısmi — üretim kuralı var, ihlal gösterimi yok | 1 |
| 6.5 | 1./2. kontrolcü, toplu atama, aya özel atama, kontrolcü filtresi, kişi yükü | Kısmi — ayrı pencerelerde | 1 |
| 6.6 | Canlı göstergeler (11 madde); simülasyon ile kaydedilmiş plan ayrımı | Kısmi | 1 |
| 7.1 | Üretim öncesi özet ve hatalı kayıt detayı | Kısmi (önizleme var, Takvim'de değil) | 1 |
| 7.2–7.3 | `-T{n}` kronolojik, değişmez, devam eden sıra, idempotent, DB unique | Var (doğrulanacak) | 1 |
| 7.4 | Test içeriği (22 alan) | Kısmi — kontrol edilecek | 2 |
| 8.1–8.3 | Yıllık Plan = operasyonel test listesi, 22 kolon, 19 filtre, kolon gizle/genişlik/sıra/sabitle, görünüm kaydet, Excel | **Yok** — test listesi ikincil sekmede, kısıtlı | 2 |
| 8.4 | Ay / kontrol / kontrolcü / direktörlük gruplu görünümler | Yok | 2 |
| 8.5 | Test detay ve tüm operasyonel işlevler korunur | Var | 2 (regresyon) |
| 9 | Yıl içinde yeni kontrol: Planlanmadı → takvimde yalnız onu planla → *Seçili Kontrollerin Testlerini Üret (n)*; geçmiş ay yok | Kısmi — seçili üretim backend'de var, Takvim'de düğme yok | 1 |
| 10 | Testi üretilmiş kontrolde değişiklik: başlamamış → güncelle; başlamış → gerekçe+onay; tamamlanmış korunur; periyot farkı analizi | Kısmi — önizlemede var, Takvim'de gösterilmiyor | 1 |
| 11 | Dönem Kontrolleri / Kontrol Testi menüden kalkar, eski adresler yönlenir, detay adresleri çalışır | Kısmi — yönlendirme var, menüde duruyor | 2 |
| 12 | Analiz ekranları seçili yılla; 8 kavramın ayrımı | Kısmi | 4 |
| 14.5 | Aktarımda ana kod korunur, `2027-BTK-0001`, `2027-…-T1` | Var (API e2e) | 4 (ekran) |
| 14.9 | Migration: kayıt korunur, eşleşme saklanır, sayım doğrulanır | Var (canlı kopyada prova) | Canlıya alma |
| 14.10 | Yıllar arası karşılaştırma ana kontrol ID ile | Kısmi | 4 |
| 16 | 30 uçtan uca senaryo | Kısmi | Her aşamada ilgili senaryolar |

## Aşama 1 — Yıllık Kontrol Takvimi ve test üretimi

**Hedef ekran:** `/controls/planning/calendar` tek bir planlama tablosu. Eski çoklu görünümler (aylık, çeyreklik, personel, direktörlük, periyot, kategori) "Analiz görünümleri" sekmesinde kalır.

Backend:
- `POST /annual-plans/:year/generate-from-inventory`: seçili yılın envanterindeki planlamaya uygun kontroller için eksik taslak kalemlerini oluşturur. Periyot, varsayılan aylar ve kontrolcüler yazılır, test oluşturulmaz. İdempotenttir; sonuç sayıları ve denetim kaydı döner.
- **Tekil dönem taşıma:** dönemsel kontrollerde kutucuk kendi penceresi içinde başka aya taşınır (ör. 3 aylıkta Mayıs → Haziran). Ay listesi açıkça saklanır ve sunucuda doğrulanır: her pencerede bir dönem, aynı ayda mükerrer yok, geçerlilik aralığına uygun.
- Takvim satırına yeni alanlar: planlanan dönem sayısı, üretilmiş test sayısı, planlama durumu (Planlanmadı / Eksik / Planlandı / Değişti) ve test üretim durumu (Üretilmedi / Kısmen / Üretildi).
- Test üretimi mevcut `apply` ile çalışır: tümü ya da `controlIds`; onay şartı korunur. Üretim öncesi özet, mevcut önizlemenin Takvim'e uyarlanmış hâlidir.

Frontend:
- Spec 6.1'deki kolonlar. Kod ve ad kolonları sabit; kolon genişlikleri ayarlanabilir; tanım tooltip'te.
- Ay kutucukları sürüklenir. Uygun hedefler vurgulanır, uygun olmayanlar soluklaşır, hedefte önizleme gösterilir. Değişiklikler yerelde birikir; Kaydet / İptal ile kalıcılaşır. Geri al / yinele ve "kaydedilmemiş n değişiklik" göstergesi bulunur.
- Satır içinde 1. ve 2. kontrolcü seçimi; seçili satırlara toplu atama; aya özel atama.
- Canlı göstergeler: spec 6.6'daki 11 madde, kaydedilmemiş değişiklikler dahil anlık hesaplanır. "Simülasyon" ile "kayıtlı plan" ayrı gösterilir.
- Onay şeridi: Taslak → Onaya gönderildi → Onaylandı → Testler üretildi. Düğmeler: *Onaya Gönder*, *Onayla / Düzeltme İste* (yönetici), *Kontrol Testlerini Üret*, *Seçili Kontrollerin Testlerini Üret (n)*.
- Sayfa içindeki ikinci yıl seçicisi kaldırılır; merkezi seçici kullanılır.
- Envanterdeki *Yıllık BT İç Kontrol Planını Üret* düğmesi yeni uca bağlanır, ardından Takvim'e yönlendirir.

Test verisi: seed'e ekip, kapasite ve planlama parametreleri eklenir; aksi hâlde iş yükü ve kapasite 0 görünür.

Kabul (senaryo 5–14, 16–18): tarayıcıda uçtan uca. Günlük, haftalık, aylık 12; 3 aylık 4; 6 aylık 2; yıllık 1. İkinci üretimde mükerrer kayıt yok. Yıl ortası yeni kontrol için yalnız onun testleri, geçmiş ay hariç.

### Aşama 1 durumu (2026-12-04) — tamamlandı, kullanıcı kontrolü bekliyor

Yapılanlar:
- `POST /controls/annual-plan/:year/generate-from-inventory` (idempotent; test üretmez; kontrolcüler önceki yıl kapsamından, yoksa kontrol tanımından; değişiklik varsa tek denetim kaydı `ANNUAL_PLAN_GENERATE_FROM_INVENTORY`).
- Takvim yeniden yazıldı (`components/controls/calendar/*`): spec 6.1 kolonları, sürükle-bırak (dönemsel çip yalnız kendi penceresinde; geçmiş ay ve geçerlilik öncesi kapalı), kaydet/iptal/geri al/yinele, satır içi ve toplu kontrolcü ataması (yalnız aktif ekip üyeleri), canlı göstergeler (simülasyon ↔ kayıtlı fark), onay şeridi, tümü/seçili test üretimi ve üretim özeti.
- Düzensiz ay dizilimi (ör. 3 aylıkta Şub/Haz/Eyl/Ara) `referenceMonth: null` + özel `selectedMonths` olarak saklanır (`customMonthGroup`, pencere başına tek ay). Üretilmiş bekleyen test taşınınca aynı test güncellenir (kod ve kimlik korunur); önizleme `taskSummary.moved` gösterir; takvimde mor çip "taşınacak T2".
- Uygulanan taslak kalemleri tam üretimde de damgalanır (`appliedAt`); sonraki düzenleme yalnız değişen kalemi "onay bekliyor"a alır.
- Seed: 2026–2027 planlama yılı + varsayılan parametreler + 6 kişilik ekip; kontrollere DERINLIK 1–3 (tahmini süre/iş yükü görünür).

Doğrulama: backend birim 170/170, e2e 390/390 (5 atlanan, önceden de atlanıyor), frontend 108/108; yeni `backend/test/kontrol-takvim-uretim.e2e-spec.ts`. Tarayıcıda (grc_verify): yıl aktarımı 2026→2027 → Planı Üret (30 kontrol) → ay taşıma + kontrolcü değişikliği → kaydet → onaya gönder (admin) → onay (mgr1) → seçili üretim (4 test) → kalan üretim (215 test; toplam 219, mükerrer yok; 12/12/12/4/2/1) → üretilmiş T2'yi taşı → onay → üretim: T2 aynı kimlik/kodla 31.05.2027'ye taşındı.

Bilinen sınırlar: tarayıcı otomasyonu fare sürüklemesiyle HTML5 sürükle-bırakı tetikleyemediği için taşıma, bileşenin gerçek DragEvent işleyicileriyle test edildi (elle sürükleme kullanıcı kontrolünde doğrulanmalı). 1600 px genişlikte ay kolonları yatay kaydırma ister.

## Aşama 2 — Yıllık BT İç Kontrol Planı (operasyonel test merkezi)
`/controls/annual-plan` doğrudan test listesi olur (spec 8.1'deki 22 kolon, 8.2'deki filtreler, 8.3'teki tablo özellikleri, 8.4'teki gruplu görünümler, Excel dışa aktarım). Eski onay sihirbazı kaldırılır (onay Takvim'e taşındı). Operasyon menüsünden Dönem Kontrolleri ve Kontrol Testi çıkar; eski adresler yönlenir. Test detay ve tüm iş akışları için regresyon yapılır.

## Aşama 3 — Kontrol Envanteri ve Excel
Ad ve tanım ayrı kolonlarda. Oluşturma yöntemi (manuel / Excel / aktarım) izlenir. Yıl bazlı düzenleme yalnız seçili yılı değiştirir. Excel import önizlemesi (eklenecek / yıla eklenecek / güncellenecek / mükerrer / hatalı; satır, alan ve hata bilgisiyle), `BTK-XXXX` kural seti, şablon ve rehber. Her ekran kendi kod biçiminde Excel üretir.

## Aşama 4 — Plan Ayarları ve analiz ekranları
Yıl yaşam döngüsü (Taslak / Aktif / Kilitli / Arşivlenmiş), kayıt sayıları, spec 3.2'deki tüm veri gruplarıyla seçmeli aktarım, çakışma seçenekleri, geçmiş. Analiz ekranları seçili yılla çalışır ve 8 kavram ayrı tutulur. Yıllar arası karşılaştırma ana kontrol ID ile yapılır.
