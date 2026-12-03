# Aşama 1 — Temel altyapı (veri modeli, güvenli yükleme, tarama, metin çıkarma, erişim)

Tarih: 2026-12-03 · Dal: `feat/dokuman-yonetimi-1` · Kapsam: yalnız backend (arayüz Aşama 2'de)

## Teslim edilenler

| Bileşen | Dosya | Durum |
|---|---|---|
| Migration (yalnız yeni tablolar + Türkçe FTS GIN indeksi) + geri alma | `prisma/migrations/20261206100000_document_management/` | Test DB'de uygulandı; CI drift kontrolü temiz |
| İzinler (`document:*`, 13 adet) + rol varsayılanları | `permission-catalog.ts`, `system-roles.ts` | Katalog testleri geçti |
| Mevcut rollere izin geçişi (DRY-RUN varsayılan, tek seferlik işaretli) | `prisma/migrate-document-permissions.ts` | Canlıda **henüz çalıştırılmadı** |
| Depolama soyutlaması (yerel disk; karantina/temiz bölgeleri; rastgele anahtar; yol kaçışı denetimi) | `storage/storage.provider.ts` | S3/MinIO **yapılandırılmadı** — seçilirse açılışta açık hata |
| Dosya denetimi: uzantı beyaz listesi, boyut, magic byte, OOXML zip bomb/yol kaçışı/şifre/makro, PDF JS/Launch/Encrypt/EmbeddedFile, UTF-8 | `security/file-inspector.ts`, `security/zip-reader.ts` | Birim testli |
| ClamAV istemcisi (INSTREAM) + compose servisi (`clamav/clamav-debian:stable`, port açık değil) | `scanning/clamav.client.ts`, `docker-compose.yml` | **Gerçek clamd ile doğrulandı** (EICAR → INFECTED, temiz DOCX, 2 MB parçalı akış) |
| PostgreSQL iş kuyruğu (SKIP LOCKED, yeniden deneme, takılı iş kurtarma) | `jobs/doc-jobs.service.ts` | e2e testli |
| Metin çıkarma (PDF sayfa bazlı, DOCX başlık stilleri TR/EN, PPTX, XLSX, MD, TXT, CSV) + bölüm ayrıştırma (BÖLÜM, MADDE, 3.2, başlık) | `extraction/*` | Birim testli; OCR **yok** → “metin bulunamadı” |
| Erişim: sınıf tavanı + kapsam (sahip/oluşturan/direktörlük/nesne erişimi/yayımlanmış açık) | `document-access.ts` | Birim + e2e (IDOR 404) |
| API: liste/arama (başlık, kod, etiket, Türkçe tam metin), detay, yükleme, yeni sürüm, düzenleme, silme (gerekçeli, yumuşak), indirme (yalnız temiz), yeniden tarama, meta | `documents.controller.ts`, `documents.service.ts` | e2e testli |
| Denetim izi (aynı transaction): CREATE, VERSION_ADD, UPDATE, CLASSIFICATION_CHANGE, DELETE, RESCAN; SYSTEM: SCAN_CLEAN/INFECTED/ERROR, EXTRACTED/EXTRACT_EMPTY; olay: DOWNLOAD | — | e2e testli |
| Kullanıcı devri: `DOCUMENT_OWNER` açık iş; oluşturma/yükleme geçmiş | `user-offboarding.service.ts` | e2e testli |

## Test sonuçları

- Birim: 743 geçti, 3 atlandı (gerçek clamd testi yalnız `CLAMAV_REAL_PORT` ile çalışır).
- `test/documents-foundation.e2e-spec.ts`: 11/11 geçti (izole `grc_db_test`, protokol uyumlu sahte clamd).
- Gerçek ClamAV: `CLAMAV_REAL_PORT=13310 npx jest clamav.real` → geçti (geçici port yönlendirici ile; kaldırıldı).
- Lint 0 hata; `nest build` temiz.

## Bilinçli sınırlar / henüz yok

- Arayüz yok (Aşama 2). Yayın onayı/yaşam döngüsü geçişleri yok (Aşama 2) — e2e'de durum doğrudan DB'den ayarlandı.
- Karşılaştırma, AI, raporlar, entegrasyon, ayarlar ekranı: Aşama 3–6.
- OCR, DOC/XLS/PPT: desteklenmiyor (açık hata mesajı).
- clamd boyut sınırı (varsayılan StreamMaxLength) yükleme sınırının (10 MB) üzerinde; aşılırsa iş FAILED → sürüm ERROR olur.

## Canlıya alma adımları (onay sonrası)

1. `./scripts/backup-db.sh`
2. `docker compose up -d clamav` (imzalar ~3–5 dk) → `docker compose build backend && docker compose up -d backend` (migration otomatik)
3. `docker compose exec backend npx ts-node prisma/migrate-document-permissions.ts` (DRY-RUN) → kontrol → `--apply`
