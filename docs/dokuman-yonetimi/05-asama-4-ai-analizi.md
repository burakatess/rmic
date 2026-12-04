# Aşama 4 — Karşılaştırma yapay zekâ analizi (hibrit mod)

Tarih: 2026-12-04 · Dal: `feat/dokuman-yonetimi-4` · Önkoşul: Aşama 3 (PR #48, birleşti)

**Gerçek modelle test YAPILMADI.** Tüm testler sahte sağlayıcıyla (e2e'de `AiProviderService.chat` taklidi, tarayıcıda yerel sahte OpenAI uyumlu sunucu) yapıldı. Gerçek modelle (canlıdaki NVIDIA NIM) deneme yalnız kullanıcı onayıyla ve test dokümanıyla yapılacak.

## Teslim edilenler

| Bileşen | Dosya | Durum |
|---|---|---|
| Kişisel veri maskeleme: TCKN (sağlama), IBAN, kart (Luhn), e-posta (Türkçe harfli), telefon | `comparison/ai/pii-mask.ts` | Birim testli |
| Gönderim politikası, parçalama, istem, çıktı doğrulama (saf fonksiyonlar) | `comparison/ai/ai-analysis.ts` | Birim testli (14 test, maskeleme dahil) |
| AI analizi servisi + iş adımı (`DOC_COMPARE_AI`) | `comparison/ai/comparison-ai.service.ts` | e2e testli |
| Uçlar: `GET /document-comparisons/:id/ai` (durum + neden), `POST /document-comparisons/:id/ai` (`document:compare` + `document:compare:ai`) | `comparison/comparison.controller.ts` | e2e testli |
| Migration: `DocComparisonAiRun` + `DocComparisonChange` üzerinde `ai*` sütunları (yalnız ekleme) + geri alma | `prisma/migrations/20261209100000_document_comparison_ai/` | Test DB'de uygulandı, drift = 0 |
| Geçici dosyanın süresi dolunca AI özeti de silinir | `temp-upload.service.ts` | — |
| Ayrılış: AI çalıştırması geçmiş sayılır | `user-offboarding.service.ts` | — |
| Arayüz: sonuç ekranında AI paneli (durum/neden, onay penceresi, özet, gönderim sayıları, hata), değişiklik başına AI önerisi (önem, kategori, açıklama, dayanak + doğrulandı/doğrulanamadı), AI önem filtresi | `app/(dashboard)/documents/compare/[id]/page.tsx`, `lib/documents-api.ts` | Tarayıcıda yerel sahte modelle doğrulandı |

## Gönderim politikası

| Koşul | Sonuç |
|---|---|
| Sağlayıcı yapılandırılmamış (`AI_ENABLED` / `AI_API_KEY`) | Başlatılamaz; “yapılandırılmadı” yazar |
| Gizli / Çok Gizli | **Hiçbir modele gönderilmez** (kurum içi model dahil) — yalnız deterministik sonuç |
| Harici uç nokta (`AI_BASE_URL` özel ağ/localhost değil) | Yalnız `DocSetting.aiExternalClassifications` (varsayılan Halka Açık + Kurum İçi) |
| Kurum içi uç nokta (localhost, 10.x, 172.16–31.x, 192.168.x, `.local`, `.internal`) | Halka Açık + Kurum İçi |
| Karşılaştırma tamamlanmamış / geçici dosya metinleri silinmiş | Başlatılamaz |
| `document:compare:ai` izni yok | Başlatılamaz; durum ucu nedeni söyler |

Politika istek anında ve iş çalışırken **yeniden** denetlenir.

## Gönderilen veri

- Yalnız **değişen, eklenen ve silinen** bölümler; değişmeyen ve yalnız yeri değişen bölümler gönderilmez.
- Metin maskelenir (`[TCKN]`, `[IBAN]`, `[KART]`, `[EPOSTA]`, `[TELEFON]`), taraf başına 4.000 karakterde kısaltılır. Parti başına ~24.000 karakter, en fazla 6 parti; fazlası gönderilmez ve sayısı gösterilir.
- **Ad-soyad gibi serbest metin kişisel veriler kural tabanlı maskelenemez**; onay penceresi bunu açıkça yazar.
- Doküman metni `<veri>…</veri>` bloğunda verilir; sistem talimatı bloktaki talimatları uygulamamasını söyler (prompt injection).
- Denetim kaydına **içerik yazılmaz**: `DOCUMENT_COMPARE_AI_REQUEST` (kullanıcı, sınıf, harici mi), `DOCUMENT_COMPARE_AI_DONE` (model, harici mi, gönderilen değişiklik/karakter, maskelenen sayılar, token, kabul/ret sayısı), `DOCUMENT_COMPARE_AI_FAILED`.

## Çıktı doğrulama

- JSON şeması: her kayıt gönderilen bir `seq`'e bağlı olmalı, önem `LOW|MEDIUM|HIGH`, açıklama boş olmamalı; tekrar ve fazlalık reddedilir (sayısı gösterilir). Kategori listede yoksa `OTHER`.
- Dayanak alıntısı o değişikliğin metninde birebir (boşluk/büyük-küçük harf duyarsız) yoksa **“alıntı metinde bulunamadı”** uyarısı gösterilir.
- Hiç geçerli kayıt yoksa çalıştırma “Model yanıtı beklenen biçimde değildi” ile başarısız olur.
- AI hiçbir kaydı değiştirmez: deterministik alanlar, özet, kullanıcı değerlendirmesi aynen kalır; yalnız `ai*` sütunları ve karşılaştırmanın `mode = HYBRID` işareti yazılır. Yeniden analiz önceki yorumları değiştirir.
- Sağlayıcı hatası: 3 deneme (geri çekilmeli); sonunda okunur hata. Deterministik sonuç etkilenmez.

## Test sonuçları

- `comparison/ai/ai-analysis.spec.ts`: **14/14** (maskeleme, politika, harici uç nokta tespiti, parçalama/sınırlar, istem veri bloğu, çıktı doğrulama).
- `test/documents-comparison-ai.e2e-spec.ts`: **6/6** — Kurum İçi + harici uç nokta: istemde e-posta/TCKN yok, `[EPOSTA]`/`[TCKN]` var, değişmeyen bölüm yok, enjeksiyon metni veri bloğunda; yorumlar ekleniyor, alıntı doğrulaması, uydurma `seq` reddi, deterministik alanlar değişmiyor, eşzamanlı istek 409, denetimde içerik yok. Yetkisiz kullanıcı 403 + neden; başkasının karşılaştırması 404; Gizli doküman gönderilmiyor (çağrı sıfır); sağlayıcı hatası 3 denemede FAILED; biçimsiz yanıt FAILED; yapılandırılmamış sağlayıcı.
- Tüm backend: birim **773 geçti** (3 atlandı), e2e **375 geçti** (5 atlandı). Typecheck temiz, lint 0 hata (kontrol karakteri ayıklayan tek düzenli ifadede gerekçeli `no-control-regex` istisnası).
- **Tarayıcı (izole yığın, gerçek ClamAV, yerel sahte AI sunucusu):** AI paneli → onay penceresi (kurum içi model, maskeleme ve ad-soyad uyarısı) → analiz → sahte sunucu ilk denemelerde erişilemezken iş yeniden denendi ve 3. denemede tamamlandı → özet, gönderim sayıları (3 değişiklik, 2 e-posta maskelendi), değişiklik başına öneri ve “metinde bulundu” dayanağı. Sahte sunucunun aldığı istemde gerçek e-posta yok, `[EPOSTA]` var.

## Bilinçli sınırlar / henüz yok

- Gerçek modelin Türkçe yorum kalitesi ve gecikmesi **ölçülmedi** (onay bekliyor).
- Ad-soyad, adres gibi serbest metin kişisel veriler maskelenmez.
- Tek model katmanı (`heavy`); maliyet/token sınırı yalnız parça sınırlarıyla.
- Raporda AI çıktısının dışa aktarımı: Aşama 5 ile eklendi (`06-asama-5-raporlar.md`).

## Canlıya alma

Yalnız yeni migration (açılışta otomatik). Yedek → `docker compose build backend frontend && docker compose up -d backend frontend`. Canlıda `AI_ENABLED=true` ve uç nokta harici (NVIDIA NIM) olduğundan, Kurum İçi / Halka Açık karşılaştırmalar `document:compare:ai` izni olan kullanıcılarca harici modele gönderilebilir hale gelir — politika değişikliği istenirse önce ayar.
