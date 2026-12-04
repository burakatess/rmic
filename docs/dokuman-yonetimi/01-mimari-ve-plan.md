# Doküman Yönetimi ve Yapay Zekâ Destekli Doküman Karşılaştırma — Mimari, Güvenlik ve Plan

Tarih: 2026-12-03 · Durum: **Kararlar alındı — Aşama 1 başladı** · Dal: `feat/dokuman-yonetimi-1`

## 1. Mevcut durum incelemesi (kanıta dayalı)

| Alan | Bulunan | Modül için anlamı |
|---|---|---|
| Yığın | NestJS 11 + Prisma 7 + PostgreSQL 16, Next.js 16 | Aynı desende yeni `documents` modülü |
| Dosya yükleme | `uploads.controller.ts`: multer `diskStorage` → `backend/uploads/YYYY-MM` (volume), uzantı↔MIME beyaz liste, `realpath` ile yol kaçışı kontrolü, boyut limiti | Yol güvenliği ve beyaz liste yeniden kullanılır; **magic-byte, SHA-256, AV, karantina yok** |
| Metin çıkarma | `ai/text-extract.service.ts`: PDF (pdf-parse v2), XLSX (exceljs); DOCX/PPTX/EML/ZIP **ertelenmiş** | DOCX/PPTX/TXT/MD/CSV/HTML çıkarıcıları eklenecek; DOC/XLS/PPT için LibreOffice **yok** |
| AI | `ai-provider.service.ts`: OpenAI uyumlu `/chat/completions`, katmanlı model (heavy/light/eval), zaman aşımı, yeniden deneme, Türkçe hata. **Canlıda AI_ENABLED=true, uç nokta harici bulut (NVIDIA NIM)** | Karşılaştırma bu sağlayıcıyı kullanır; **gizlilik sınıfına göre harici modele gönderim politikası şart** |
| Embedding/arama | `ai-embedding.service.ts`, `library/retrieval.service.ts`: pgvector **yok**, `Float[]` + bellek içi kosinüs | Tam metin arama için PostgreSQL `tsvector` (`turkish`/`simple`) + GIN; anlamsal arama ikinci aşama |
| Gizlilik | `source-confidentiality.ts`: PUBLIC/INTERNAL/RESTRICTED/CONFIDENTIAL, izinden türetilir | Doküman sınıflandırması aynı 4 seviyeye eşlenir (Halka Açık/Kurum İçi/Gizli/Çok Gizli) |
| RBAC | `permission-catalog.ts` (58 izin, `enforcedIn` dürüst gösterge), `RolesGuard`, `matchesPermission`, `PermissionGate` | Yeni `document` izin grubu; nesne düzeyi erişim servisi |
| Onay | `workflow`/`approvals`: maker-checker, “Taleplerim”, canlı hesaplanan bildirimler | Doküman yayın onayı aynı “talep eden karar veremez” kuralıyla |
| Denetim izi | `auditLog` aynı transaction (CLAUDE.md) | Her yazma, indirme, AI gönderimi loglanır |
| Rapor üretimi | `docx`, `exceljs` bağımlılıkları var; PDF üretici **yok** | DOCX/XLSX/HTML hazır; PDF için `pdfkit` veya HTML→PDF (Chromium yok) kararı |
| Kuyruk | Yok (cron: `@nestjs/schedule`) | PostgreSQL tabanlı iş tablosu (`FOR UPDATE SKIP LOCKED`) veya Redis/BullMQ |
| Altyapı | docker-compose: postgres, backend, frontend. **MinIO, ClamAV, Redis, LibreOffice, OCR yok.** Disk: **5,1 GB boş** | Her eksik bağımlılık ekranda “yapılandırılmadı” olarak gösterilir, çalışıyor gibi sunulmaz |

## 2. Mimari

```
Frontend (Next.js)  /documents/*  ── api.ts ──►  DocumentsModule (NestJS)
                                                ├─ DocumentsController / ComparisonsController / DocSettingsController
                                                ├─ DocumentService (depo, sürüm, yaşam döngüsü, arama)
                                                ├─ DocumentAccessService (RBAC + nesne düzeyi + sınıflandırma)
                                                ├─ IngestPipeline: Upload → Doğrulama → AV → Karantina/Temiz → Metin çıkarma → Normalizasyon → İndeks
                                                ├─ ComparisonEngine
                                                │    ├─ DeterministicDiff (bölüm/madde ağacı + satır/kelime diff; AI'sız çalışır)
                                                │    └─ AiAnalyzer (parça bazlı, JSON şema doğrulamalı, kaynak atıflı) — politika izin verirse
                                                ├─ ReportRenderer (HTML, DOCX, XLSX, PDF)
                                                ├─ JobRunner (PostgreSQL iş tablosu, yeniden deneme, iptal, ilerleme)
                                                └─ StorageProvider (arayüz) → LocalDiskStorage | S3Storage(MinIO/S3)
```

İlkeler: dosya içeriği DB'de tutulmaz (yalnız meta + çıkarılmış metin/parçalar); her adım iş tablosunda durumlu; AI çökerse deterministik sonuç yine üretilir ve rapor “AI analizi yapılmadı: sebep” der.

## 3. Veri modeli (Prisma — yalnız eklemeli migration, mevcut tablolara dokunmaz)

- `Document`: kod (backend üretir, `DOC-2026-0001`), başlık, tür, kategori, sahip, direktörlük, sınıflandırma, durum (`DRAFT|IN_REVIEW|APPROVED|PUBLISHED|ARCHIVED|SUPERSEDED`), yürürlük/gözden geçirme tarihleri, `currentVersionId`, `deletedAt`, etiketler.
- `DocumentVersion`: sürüm no, `storageKey`, ad (sanitize), MIME (sniff), boyut, `sha256`, `scanStatus` (`PENDING|CLEAN|INFECTED|ERROR|SKIPPED_NO_SCANNER`), `extractStatus`, sayfa sayısı, değişiklik notu, yükleyen.
- `DocumentChunk`: sürüm, sıra, bölüm yolu (ör. `3.2.a`), sayfa, metin, `tsv` (tsvector, generated) — tam metin arama ve AI parçalaması.
- `DocumentLink`: doküman ↔ Control/Risk/Finding/Action/Regulation; `source` (`MANUAL|AI_SUGGESTED`), `status` (`SUGGESTED|ACCEPTED|REJECTED`), onaylayan.
- `DocumentAccess`: nesne düzeyi ek erişim (kullanıcı/direktörlük, `VIEW|EDIT`).
- `DocumentApproval`: yayın onayı (talep eden ≠ onaylayan).
- `Comparison`: kaynak/hedef sürüm (veya geçici yükleme), mod (`DETERMINISTIC|HYBRID`), durum, ilerleme, AI kullanıldı mı + model + gerekçe, kullanıcı.
- `ComparisonFinding`: tür (`ADDED|REMOVED|MODIFIED|MOVED|OBLIGATION_CHANGE|DEADLINE_CHANGE|RISK_IMPACT…`), önem, kaynak/hedef bölüm ve alıntı, AI açıklaması, güven, kullanıcı değerlendirmesi.
- `TempUpload`: geçici karşılaştırma dosyası, `expiresAt` (varsayılan 24 saat), zamanlanmış temizlik.
- `DocJob`: tür, payload, durum, deneme sayısı, `runAfter`, kilit, hata (iç detay istemciye gitmez).
- `DocSetting`: parametreler (boyut limiti, izinli türler, geçici saklama süresi, AI politikası, parça boyu…).

KVKK: kişisel veri alanı eklenmez (sahip/yükleyen = mevcut `User` FK). Yeni kullanıcı FK'leri `OFFBOARD_CATEGORIES` (sahiplik = açık iş) ve `historyRefs`'e (yükleyen/onaylayan = geçmiş) eklenir.

## 4. Güvenlik tasarımı

1. **Yükleme hattı**: uzantı beyaz listesi → boyut (varsayılan 10 MB, ayarlanabilir) → **magic-byte sniff** (PDF `%PDF`, OOXML = ZIP + `[Content_Types].xml`, düz metin UTF-8 doğrulama) → OOXML için **zip bomb** (girdi sayısı, toplam açılmış boyut, sıkıştırma oranı) ve makro (`vbaProject.bin`) reddi → dosya adı sanitizasyonu, depolama anahtarı rastgele (kullanıcı adı yolda yok) → SHA-256 → **karantina** alanına yazılır → AV taraması → temizse “clean” alanına taşınır.
2. **AV yoksa**: `scanStatus=SKIPPED_NO_SCANNER`; ayar `requireAvScan=true` ise dosya karantinada kalır ve kullanılamaz; false ise kullanılabilir ama her ekranda “virüs taraması yapılmadı” rozeti görünür. Çalışıyor gibi gösterilmez.
3. **Erişim**: izin (`document:*`) + kayıt kapsamı (sahip/direktörlük/`DocumentAccess`) + sınıflandırma tavanı (`maxConfidentialityFor` genişletilir). Liste, arama, indirme, karşılaştırma, rapor — hepsi aynı `DocumentAccessService.where()` filtresinden geçer (IDOR testleri).
4. **İndirme**: yalnız backend akışı, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`; doğrudan dosya URL'si yok. Her indirme denetim kaydı.
5. **AI veri politikası**: sınıf → izin verilen hedef (`NONE | INTERNAL_MODEL | EXTERNAL_MODEL`). Harici modele gönderim öncesi kişisel veri maskelemesi (TCKN, IBAN, e-posta, telefon regex), gönderilen parça sayısı/karakter ve model denetim kaydına yazılır (içerik yazılmaz).
6. **Prompt injection**: doküman metni sistem talimatından ayrı, sınırlandırılmış blokta “veri” olarak verilir; model çıktısı JSON şema ile doğrulanır; her bulgu kaynak bölüm/alıntıya bağlanmak zorunda, alıntı kaynak metinde bulunamazsa bulgu “doğrulanamadı” işaretlenir; AI çıktısı hiçbir kaydı otomatik değiştirmez (öneri → kullanıcı onayı).
7. **DoS**: sayfa/karakter/parça üst sınırları, kullanıcı başına eşzamanlı iş limiti, throttler.

## 5. İzinler (yeni `document` grubu)

`document:view`, `document:create`, `document:edit`, `document:approve`, `document:delete`, `document:download`, `document:compare`, `document:compare:ai`, `document:report:export`, `document:link`, `document:settings`, `document:classified:secret`, `document:classified:topsecret`. Varsayılanlar `system-roles.ts` + hedefli izin geçişi ile (mevcut özel roller bozulmaz).

## 6. Aşamalı plan (her aşama ayrı dal + PR; her deploy öncesi `backup-db.sh`)

| # | Aşama | Çıktı | Test |
|---|---|---|---|
| 1 | Veri modeli + izinler + StorageProvider + güvenli yükleme hattı | Migration, `documents` modülü iskeleti, magic-byte/zip-bomb/SHA-256/karantina | Birim (sniff, zip bomb, yol), e2e (yetki, IDOR, denetim izi atomikliği) |
| 2 | Doküman Deposu + sürümleme + yaşam döngüsü + onay + tam metin arama | Depo ekranı, detay, sürüm geçmişi, yayın onayı | e2e: maker-checker, sınıflandırma görünürlüğü, arama kapsamı |
| 3 | Deterministik karşılaştırma + iş kuyruğu + geçici yükleme | Karşılaştırma ekranı (yan yana/birleşik), bölüm ağacı diff | Birim: diff motoru (taşınan/değişen madde), e2e: geçici dosya süresi dolunca silinir |
| 4 | AI analizi (politika, maskeleme, parçalama, şema doğrulama) | Hibrit sonuç, kaynak atıflı bulgular | Sahte sağlayıcı ile birim/e2e; gerçek modelle **yalnız onayınızla** test dokümanı üzerinde |
| 5 | Raporlar (HTML/DOCX/XLSX/PDF) + geçmiş | Rapor ekranı, dışa aktarma | Dosya üretim testleri — tamam, bkz. `06-asama-5-raporlar.md` |
| 6 | Kontrol/Risk/Bulgu/Aksiyon entegrasyonu (AI önerisi → onay) + Genel Bakış + Ayarlar | Bağlantı paneli, gösterge kartları | e2e |
| 7 | Son rapor, kılavuz, canlıya alma | `docs/dokuman-yonetimi/99-gelistirme-raporu.md` | Tam regresyon |

## 7. Kararlar (2026-12-03, kullanıcı)

1. **Depolama**: yerel disk (backend volume; `quarantine/` ve `clean/` ayrı) + `StorageProvider` arayüzü; S3/MinIO sonradan ayarla.
2. **Virüs tarama**: ClamAV konteyneri eklenir (clamd TCP 3310, INSTREAM). Temiz çıkmayan dosya karantinada kalır; clamd erişilemezse dosya `PENDING` bekler ve iş yeniden denenir.
3. **Kuyruk**: PostgreSQL iş tablosu (`FOR UPDATE SKIP LOCKED`).
4. **AI politikası**: harici modele yalnız Halka Açık + Kurum İçi (maskeleme + gönderim kaydı); Gizli/Çok Gizli yalnız deterministik. Ayarlardan değiştirilebilir.
5. **Kapsam dışı (şimdilik)**: OCR, DOC/XLS/PPT (LibreOffice) — “desteklenmiyor” mesajıyla reddedilir.
