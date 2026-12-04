# Aşama 3 — Deterministik doküman karşılaştırma

Tarih: 2026-12-04 · Dal: `feat/dokuman-yonetimi-3` · Önkoşul: Aşama 2 (PR #46, birleşti)

Bu aşamada **yapay zekâ kullanılmaz**. Sonuç kural tabanlı ve tekrarlanabilirdir; yapay zekâ analizi Aşama 4'te bu sonucun üzerine eklenecek.

## Teslim edilenler

| Bileşen | Dosya | Durum |
|---|---|---|
| Karşılaştırma motoru (saf fonksiyon): bölüm eşleme, kelime farkı, kural tabanlı işaretler, boyut sınırları | `comparison/diff-engine.ts` | Birim testi 16/16 |
| Migration: `DocTempUpload`, `DocTempChunk`, `DocComparison`, `DocComparisonChange` + 3 enum, geri alma (`down.sql`) | `prisma/migrations/20261208100000_document_comparison/` | Yalnız yeni tablo/enum; mevcut tablolara dokunmaz. Test DB'de uygulandı, drift = 0 |
| Geçici yükleme hattı (inceleme → karantina → ClamAV → CLEAN → metin/bölüm çıkarma), süre sonu temizliği | `comparison/temp-upload.service.ts` | e2e testli + tarayıcıda gerçek ClamAV ile doğrulandı |
| Karşılaştırma servisi + iş kuyruğu adımı (`DOC_COMPARE`) | `comparison/comparison.service.ts` | e2e testli |
| Uçlar + DTO'lar | `comparison/comparison.controller.ts`, `comparison/comparison.dto.ts` | `document:compare` izni |
| Ortak tarama/çıkarma yardımcıları (sürüm ve geçici yükleme aynı kodu kullanır) | `document-pipeline.service.ts` (`scanBuffer`, `extractChunks`) | Aşama 1–2 e2e gerilemesiz |
| Ayrılış/silme: karşılaştırma, geçici yükleme ve değişiklik değerlendirmesi geçmiş sayılır | `user-offboarding.service.ts` (`historyRefs`) | — |
| Arayüz: yeni karşılaştırma (taraf başına “depodaki doküman + sürüm” veya “dosya yükle”) + Karşılaştırmalarım listesi | `app/(dashboard)/documents/compare/page.tsx` | Tarayıcıda doğrulandı |
| Arayüz: sonuç ekranı — özet kartları (filtre), işaret filtreleri, değerlendirme filtresi, yan yana / birleşik görünüm, bölüm ağacı, değerlendirme (Önemli/Önemsiz/Sıfırla + not), çalışırken kendiliğinden yenileme | `app/(dashboard)/documents/compare/[id]/page.tsx` | Tarayıcıda doğrulandı |
| Sürümler sekmesinde “vN ile karşılaştır” (iki taraf da temiz + metni çıkarılmışsa) | `app/(dashboard)/documents/[id]/page.tsx` | Tarayıcıda doğrulandı |
| Menü: “Doküman Yönetimi → Karşılaştırma” (`document:compare`) | `Sidebar.tsx` | — |

## Uçlar

| Yöntem | Yol | Not |
|---|---|---|
| POST | `/document-temp-uploads` | multipart `file` + `classification`; yalnız yükleyen görür |
| GET | `/document-temp-uploads`, `/document-temp-uploads/:id` | süresi dolmamış, kendi yüklemeleri |
| DELETE | `/document-temp-uploads/:id` | dosya iki bölgeden silinir; kullanan karşılaştırmaların metinleri temizlenir |
| POST | `/document-comparisons` | `{ source: { versionId } \| { tempUploadId }, target: … }` |
| GET | `/document-comparisons`, `/document-comparisons/:id` | yalnız oluşturan; detayda değişiklikler |
| PATCH | `/document-comparisons/:id/changes/:changeId` | `{ review: OPEN\|CONFIRMED\|DISMISSED, note? }` |
| DELETE | `/document-comparisons/:id` | yumuşak silme |

## Kurallar

- **Taraflar:** kalıcı sürüm → kullanıcının görebildiği doküman + virüs taraması temiz + metni çıkarılmış olmalı (değilse okunur 400). Geçici dosya → yalnız kendi yüklemesi, süresi dolmamış; tarama sürerken de seçilebilir (iş dosyayı bekler), zararlı/taranamayan/metinsiz dosya reddedilir.
- **Gizlilik sınıfı:** karşılaştırma iki tarafın en yüksek sınıfını alır. Okuma anında sınıf tavanı ve sürüm tarafları için **güncel** doküman erişimi yeniden denetlenir: doküman silinir ya da erişim kalkarsa sonuç okunamaz (403).
- **Görünürlük:** karşılaştırmayı yalnız oluşturan görür; başkası 404 alır (IDOR testi).
- **İş akışı:** oluşturma → `DOC_COMPARE` işi (PostgreSQL kuyruğu). Geçici taraf hazır değilse iş geri çekilmeyle yeniden denenir; tarama/çıkarma bitince bekleyen iş hemen uyandırılır. Zararlı/hatalı dosyada karşılaştırma okunur hatayla `FAILED` olur.
- **Saklama:** değişmeyen/yeri değişen bölümde yalnız hedef metni, silinen bölümde yalnız kaynak metni, değişen bölümde iki metin + kelime farkı saklanır.
- **Geçici dosya süresi** (`DocSetting.tempRetentionHours`, varsayılan 24 saat): dosya (karantina ve temiz bölge), bölüm parçaları ve onu kullanan karşılaştırmaların değişiklik metinleri silinir; özet sayılar ve taraf etiketleri kalır (`contentPurgedAt`). Temizlik iş kuyruğu çalışan her örnekte 10 dakikada bir çalışır (`DOC_TEMP_CLEANUP_INTERVAL_MS`); çok örnekte güvenli (koşullu silme, idempotent dosya silme).
- **Sınırlar** (`DEFAULT_COMPARE_LIMITS`): taraf başına 3000 bölüm / 3 milyon karakter; benzerlik çifti ve kelime farkı hücre üst sınırı. Aşılırsa okunur hata; kelime farkı sınırı aşılırsa bölüm bütün olarak “silindi+eklendi” gösterilir.
- **Denetim olayları:** `DOCUMENT_TEMP_UPLOAD`, `DOCUMENT_TEMP_SCAN_CLEAN/INFECTED/ERROR` (SYSTEM), `DOCUMENT_TEMP_DELETE`, `DOCUMENT_TEMP_EXPIRED` (SYSTEM), `DOCUMENT_COMPARE_CREATE`, `DOCUMENT_COMPARE_DONE/FAILED` (SYSTEM), `DOCUMENT_COMPARE_CHANGE_REVIEW`, `DOCUMENT_COMPARE_DELETE`. Ana kayıtla aynı transaction'da yazılır.

## Eşleme ve işaretler (motor)

1. Normalize metni birebir aynı bölümler → en uzun artan alt dizi ile **Değişmedi** / **Yeri değişti**.
2. İçerik benzerliği ≥ 0,75 (başlık numarası hariç kelime kümesi) → **Değişti** (yolu farklıysa “Yeniden numaralandı”).
3. Aynı bölüm yolu ve benzerlik ≥ 0,3 → **Değişti**; ardından içerik benzerliği ≥ 0,5.
4. Kalanlar **Silindi** / **Eklendi**.

İşaretler yalnız değişen bölümlerde ve Türkçe harf sınırlarıyla: **süre** (“30 gün” → “15 iş günü”, “üç ayda”), **tarih** (gg.aa.yyyy, “1 Ocak 2027”), **oran/tutar** (süre ve tarih dışı sayılar; başlık numarası sayılmaz), **yükümlülük ifadesi** (zorunlu, yükümlü, gerekir, şarttır, yasaktır, -malı/-meli, -amaz/-emez, -abilir/-ebilir), **yeniden numaralandırma**. Arayüz bunların kural tabanlı olduğunu, hukuki yorum olmadığını ve doğrulanması gerektiğini belirtir.

## Test sonuçları

- `comparison/diff-engine.spec.ts`: **16/16** — bölüm birleştirme, aynı doküman, eklenen/silinen/değişen (fark tersinir), yeri değişen, yeniden numaralandırılan, düşük benzerlikte silindi+eklendi, boş kaynak, sınırlar, kelime farkı, Türkçe büyük/küçük harf, işaretler.
- `test/documents-comparison.e2e-spec.ts`: **6/6** — sürüm↔sürüm (kuyrukta bekleme, sonuç, işaret ayrıntısı, saklama kuralı, değerlendirme, girdi doğrulama, yetkisiz 403, IDOR 404, denetim izi, doküman erişimi kalkınca 403, yumuşak silme); görünmeyen Gizli sürüm reddi; geçici dosya↔sürüm (tek kuyrukta tarama+çıkarma+karşılaştırma, yalnız yükleyen görür, 24 saat süre); zararlı geçici dosya (karantinada kalır, bekleyen karşılaştırma okunur hatayla başarısız, yeni karşılaştırma 400); **süresi dolan geçici dosya** (iki bölgeden dosya + parçalar silinir, karşılaştırma metinleri temizlenir, özet ve etiket kalır, geçici dosya kullanmayan karşılaştırma ve kalıcı doküman dosyaları etkilenmez, SYSTEM denetim kaydı); kullanıcının geçici dosyayı silmesi.
- Tüm backend: birim **759 geçti** (3 atlandı), e2e **369 geçti** (5 atlandı), 37/37 dosya. Backend/Frontend typecheck temiz, lint 0 hata.
- **Tarayıcı (izole yığın, gerçek ClamAV konteyneri):** iki sürüm yükleme → Sürümler sekmesinde “v1 ile karşılaştır” → Sırada → kendiliğinden Tamamlandı; özet (%50 benzer, 2 değişti/2 eklendi/1 silindi), yeniden numaralandırma + süre + yükümlülük + oran işaretleri, kelime farkı; değerlendirme notu + “Önemli”; yeni karşılaştırma ekranında depodan sürüm + geçici dosya yükleme (gerçek tarama → Hazır, silinme zamanı) → sonuç (%93, yalnız Madde 3 değişti); birleşik görünüm. Konsol hatası yok.

## Bilinçli sınırlar / henüz yok

- Sınır testleri birim düzeyinde; çok büyük dosyayla uçtan uca yük testi yapılmadı.
- Karşılaştırma yalnız oluşturana görünür; paylaşma/rapor dışa aktarma Aşama 5'te.
- Bölüm başlığı tanıma Aşama 1'deki yapı çıkarımına bağlıdır (MADDE N, 1.2.3, numaralı başlıklar). Başlıksız serbest metin tek bölüm olarak karşılaştırılır (yine kelime farkı gösterilir).
- Yapay zekâ analizi (değişiklik önem derecesi, özet): Aşama 4 — gerçek modelle yalnız kullanıcı onayıyla.

## Canlıya alma

Yalnız yeni migration (backend açılışında otomatik `migrate deploy`). Yedek (`./scripts/backup-db.sh`) → `docker compose build backend frontend && docker compose up -d backend frontend`. Aşama 1 izin geçişi canlıda henüz yapılmadıysa önce DRY-RUN, sonra `--apply`. Geri alma: `down.sql` (yalnız bu aşamanın tabloları).
