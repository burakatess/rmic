# Kontrol Yönetimi revizyonu

Bu plan paylaşılan 14–17. bölümleri ve depodaki mevcut uygulamayı esas alır. Önceki master metnin 1–13. bölümleri paylaşılmadı. Görsel işlem akışını gösterir. Envanter kodunda metindeki BTK-XXXX standardı geçerlidir.

| Gereksinim | Mevcut temel | Geliştirme ve kabul |
| --- | --- | --- |
| 14.1–14.4 Kodlar ve dönemler | Control, ControlYearScope, ControlTest, RecordCounter, CodeAlias | Tireli kodlar, kalıcı sayaçlar, yıllık takvim kimliği, aylık operasyonel testler; kabul 3, 5, 9–14, 23–24 |
| 14.2, 14.8 Yıllık veri modeli | Control ana kimlik ve ortak özellikler, kapsam ve taslak yıl bazlı | Yıl bazlı envanter sürümü ve eşleştirmeler; planlanan dönem kimliği ve benzersizliği; kabul 15, 18, 25, 27, 30 |
| 14.5 Yıl ayarları ve aktarım | PlanningYear, PlanningParameter, PlanningTeamMember, kapsam kopyalama | Seçimli önizleme ve aktarım geçmişi, hedefte ana kimliğe göre tek kayıt, operasyonel veriye dokunmama; kabul 1–2, 21–25 |
| 14.3, 14.6 Takvim ve iş yükü | Takvim analiz motoru, taslak değişiklikleri, onaylı uygulama | Envanterden takvime geçiş, sürükle-bırak ve geri alma, ay bazlı atama, seçili üretim ve kontrollü revizyon; kabul 5–8, 15–18, 26 |
| 14.4, 15 Operasyonel plan | Yıllık plan çalışma alanı, dönem ve test listeleri, test detay rotası | Operasyonel listeleri birleştirme, filtreler, tablo tercihleri, gruplama ve yönlendirme; kabul 17–20, 28–29 |
| 14.7 Excel | Satır önizlemesi, parametre/organizasyon ve eşleştirme doğrulamaları | Envanter ve plan kodlarını ayırma, seçili yıla ekleme/güncelleme ve çıktı doğrulaması; kabul 4 |
| 14.9 Geçiş | UUID/CUID ilişkileri, denetim izi ve eski kod takma adları | Kayıtları yerinde dönüştürme, çakışan kayıtları ayrı tutma, sayıları ve bağlantıları karşılaştırma; kabul 27, 29 |
| 14.10 Karşılaştırma | Planlama analizi iç sistem ID’si üzerinden grupluyor | Yıl bazlı tanım, eşleştirme, test sonuçları ve gerçekleşen iş yükü; kabul 25–27 |
| 15–17 Entegrasyon | RBAC ve yıl bazlı operasyonel erişim politikası | Mevcut davranışları koruma, statik kontroller ve izole veri tabanında regresyon; kabul 1–30 |

Önce görünür kimlikler ve sayaç geçişi, ardından operasyonel dönem üretimi ve normal giriş noktaları, sonra yıllık envanter/aktarım, ekranlar ve karşılaştırma. Var olan onay ve yetki denetimleri her aşamada korunur.

## Veritabanı geçişi

Üretim öncesinde bir yedekte ana kontrol, kapsam, test ve kod takma adı sayıları alınmalı. Kod biçimleri, aynı sayıya normalleşen ana kodlar, testlerin yıl-kapsam uyuşmazlıkları ve atanamayan eski satırlar incelenmeli. Geçiş, ilişkilerin kullandığı sistem ID’lerini koruyarak görünen kodları değiştirir. Kod normalleşmesi çakışırsa iki kayıt ayrı kalır. Eski kodlar CodeAlias tablosunda tutulur.

Geçişi önce izole PostgreSQL üzerinde doğrula. Canlı geçiş için yazmaları durdur, veritabanı yedeğini al, migration'ı ve uygulama sürümünü aynı bakım penceresinde yayımla, kayıt sayıları ve bağlantıları doğrula. SQL işlemi hata verirse transaction bütünüyle geri alınır. Canlıya geçiş sonrası geri dönüş için önceki uygulama sürümüyle birlikte geçiş öncesi veritabanı yedeğini kullan. Yedek dönüşü geçiş sonrası yazmaları geri alacağı için bu aralıkta yazmaları açmadan doğrulamayı tamamla.

## Uygulama ve kabul durumu

| Kabul maddeleri | Sonuç | Doğrulama |
| --- | --- | --- |
| 1, 21–25 | Yıl tanımlama, seçmeli aktarım, önizleme ve geçmiş, aynı ana kimlik, yıla göre test sayacı ve bağımsız düzenleme | API E2E |
| 2, 3, 4, 5 | Ortak yıl seçimi, otomatik envanter kodu, seçili yıl Excel kaydı ve takvimde yıllık kod | TypeScript, frontend testleri ve API E2E. Chrome envanter senaryosu yeni kontrol oluşturmayı ve yıllık plan akışı envanterden takvime geçişi doğruladı. |
| 6, 7, 8 | Kalıcı taslak dönemleri, takvimde taşıma, geri alma ve yeniden uygulama, kapasite önizlemesi, yıllık ve aya özel kontrolcüler | API ve kapasite hesaplama testleri. Chrome senaryosu ayı sürükleyip kaydetmeyi ve geri almayı doğruladı. |
| 9–18 | Periyoda göre test üretimi, seçili üretim, yeniden deneme, geçerlilik başlangıcı, kodu koruyarak test taşıma, tamamlanmış kayıt koruması | API E2E. Onaylı test geçmişteki ay ve kontrolcüsüyle korunur. |
| 19, 20, 28, 29 | Operasyonel test/dönem listeleri yıllık planda, eski liste adreslerinden yönlendirme, test detay adresleri, filtre ve kullanıcıya özel kolon tercihleri | TypeScript ve mevcut frontend testleri. Tarayıcıda (izole yığın) doğrulandı: `/controls/testing?status=BEKLIYOR` ve `/controls/agenda` filtreleri koruyarak yıllık plana yönlenir; gizlenen kolon sayfa yenilendikten sonra da gizli kalır ve tercih kullanıcıya özel anahtarda (`table-cols-control-tests-{userId}`) tutulur. |
| 26, 27, 30 | Yıl bazlı kapasite ve karşılaştırma, yıllık risk/mevzuat eşleştirmeleri ve organizasyon hiyerarşisi, yetki sınırları | API ve hesaplama testleri, sentetik PostgreSQL migration kontrolü |

### Ekranlar ve API değişiklikleri

- Kontrol Envanteri yıl bağlamıyla listelenir. Yeni kontrol ve düzenleme formları ad, tanım ve otomatik ana kodu ayrı işler.
- Takvim, taslak dönemlerini plan kaydedildiği anda saklar. Ay taşıma ve geri alma işlemleri taslak kimliğini korur. İlk test üretimi o kimliği operasyonel kayda taşır. Onaylanmış eski testlerin kimliği ve geçmişi korunur.
- Geçmiş dönem isteği takvimde gerekçesiyle kaydedilir ve plan önizlemesinde onaycıya gösterilir. Planı farklı bir yönetici onayladıktan sonra geçmiş testler üretilebilir. Doğrudan kapsam uçlarındaki geçmiş dönem istisnası sistem yöneticisine açıktır.
- Yıllık BT İç Kontrol Planı planlama, dönem kontrolleri ve operasyonel test görünümlerini içerir. Eski liste rotaları filtreleri koruyarak yönlendirir. Sistem ID'sine dayanan detay rotaları kullanılmaya devam eder.
- Kontrol-Risk Eşleştirme ekranı seçili yılın risklerini ve mevzuat maddelerini gösterir ve düzenler. Yönetici yazma ucu `PUT /controls/:id/annual-mappings`.
- Organizasyonel Kapsam ekranı seçili yıldaki GMY, direktörlük, birim, servis ve ekip düzenini yönetir. Kurum kataloğu yeni referans eklemek için kullanılabilir. Yönetici okuma ve yazma uçları `GET/PUT /controls/planning/years/:year/organization`.
- Plan Ayarları aktarım önizlemesi, uygulama ve işlem geçmişi sunar. Eşleştirmeler hedef yılda zaten bulunan envanter kayıtlarına envanteri yeniden kopyalamadan aktarılabilir. Organizasyon aktarımı hedef yılın hiyerarşisini kaynak yıldan alır. Yönetici uçları `POST /controls/planning/years/transfer` ve `GET /controls/planning/years/:year/transfers`.
- Kontrol kayıt API'leri isteğe bağlı `planningYear` bağlamı alır. Plan önizleme ve uygulaması isteğe bağlı `controlIds` listesi alır. Test taslağı ve tamamlama API'leri isteğe bağlı `actualHours` kabul eder.
- Mevcut JWT, rol, test yürütme ve ikinci kontrolcü onayı akışları kullanılmaya devam eder.

### Geçiş ve doğrulama

- PostgreSQL sentetik veri doğrulamasında üç kontrol, bir kapsam ve iki testin sayısı ile sistem ID'leri korundu. Beş eski kod eşleştirmesi, üç yıllık envanter satırı ve iki dönem kimliği doğrulandı. Bir tamamlanmış testin sonucu, statüsü ve kanıt bağlantısı korundu. Çakışan kodlardan biri ayrı numaralandırıldı.
- Dolu eski taslak üzerinde 12 kalıcı dönem, eski operasyonel kimlikle eşleşme, sonuç ve kanıtın korunması ile organizasyon kopyası doğrulandı.
- **Canlı verinin kopyasında prova (2026-12-04):** canlı yedek, izole test PostgreSQL'ine geri yüklendi ve 20261211–20261219 migration'ları uygulandı. Kayıt sayıları öncesi/sonrası aynı: kontrol 5, sürüm 5, kapsam 0, test 0, taslak 2, taslak kalemi 8, parametre 79, denetim kaydı 25. Kodlar `BTK.99xx` → `BTK-99xx` oldu, sistem ID'leri korundu, 5 kod takma adı yazıldı. Yıllık envanter 2026 için 5, 2027 için 3 satır oluştu; organizasyon yılları 2026 ve 2027. Taslak dönemleri periyoda göre doğru üretildi (Aylık 12, 3 Aylık 4, Yıllık 1, Günlük 12, 6 Aylık 2).
- **Dikkat — bir sonraki canlı kontrol kodu `BTK-10000` olacak.** Canlıdaki mevcut kodlar `BTK.9901…` aralığında olduğu için `control-code` sayacı 9999'a ayarlanır. Kodlar 4 haneden kısa olmadığı sürece biçim geçerlidir; istenirse bakım penceresinde sayaç elle düşürülebilir (yalnız mevcut en büyük kodun altına inmeden).
- **Şema kayması giderildi:** Codex'in migration'ları sonrası `prisma migrate diff` iki tablodaki `updatedAt` varsayılanı yüzünden fark veriyordu (CI bunu hata sayar). `20261219100000_drop_updated_at_defaults` eklendi; kayma hem canlı kopyada hem e2e veritabanında 0.
- **Seed yeni standarda geçirildi:** seed eski biçim (`K-2026-0001`, `TST-2026-0001`) üretiyordu ve yıllık envanter/dönem kimliği oluşturmuyordu. Artık 30 kontrol `BTK-0001…0030`, 219 test `2026-BTK-0001-T1…` (hepsi dönem kimliği ve sıra numarasıyla), 30 yıllık envanter satırı ve `control-code` sayacı 30. `maintenance/resync-record-counters.sql` iki biçimi de tanır.
- Üretim veritabanına geçiş henüz uygulanmadı; bakım penceresi ve onay gerekir.
- Birim testleri backend 795 geçti, bir atlandı. Frontend 98 geçti. Tam API E2E koşusu (izole test veritabanı, AI adresi kapalı porta yönlendirilmiş): **387 geçti, 5 atlandı, 0 başarısız**. Codex'in raporladığı beş başarısızlık bu ortamda tekrarlanmadı (doküman tarama/karşılaştırma ve NVIDIA çağrısı test ortamı ayarına bağlıydı). Bir koşuda `security.e2e-spec` içinde tek test aralıklı düştü; tek başına 30/30 ve sonraki tam koşuda geçti.

- Next.js üretim derlemesi Webpack ile geçti. Turbopack bu ortamda geliştirme sırasında kullandığı yerel porta erişemedi. Chrome'da yeni kontrol oluşturma ve yıllık plan senaryosu geçti. Takvimde ayı sürükleyip kaydettikten sonra aynı dönem kimliğinin korunduğu doğrulandı.

### Açık kapsam ve teknik borç

- Master metnin 1–13. bölümleri paylaşılmadı. Bu bölümlerdeki ek davranışlar doğrulanamadı.
- Organizasyon migration'ı mevcut kataloğu kayıtlı yıllara başlangıç kopyası olarak işler. Daha önce ayrı kaydedilmemiş tarihsel adlar ve üst birimler için eski organizasyon yapısı yeniden üretilemez.
- Bu revizyonun canlı veritabanı üzerinde yürütülmesi bakım penceresi gerektirir. Canlı verinin kopyasında prova yapıldı (yukarıda); canlıda aynı sayım kontrolü tekrarlanmalı.
- Ay bazlı kapasite önizlemesi kayıt öncesinde takvim satırındaki değişikliği simüle eder. Kayıt sonrasında backend kapasiteyi yeniden hesaplar. Chrome temel sürükle-bırak ve geri alma akışını doğruladı. Diğer takvim görünümlerinin bütün kombinasyonları ayrıca sınanmadı.
- Gerçekleşen iş yükü yürütücünün girdiği süreyi kullanır. Önceden kayıtlı süresi olmayan testler için değer boş kalır.
