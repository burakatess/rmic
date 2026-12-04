# Aşama 5 — Karşılaştırma raporları (HTML / DOCX / XLSX / PDF) + rapor geçmişi

Tarih: 2026-12-04 · Dal: `feat/dokuman-yonetimi-5` · Önkoşul: Aşama 4 (PR #49) ve görüntüleme (PR #50), ikisi de birleşti

## Teslim edilenler

| Bileşen | Dosya | Durum |
|---|---|---|
| Biçimden bağımsız rapor modeli: etiketler, sınırlar, AI bölümü, gizlilik işareti, hücre temizliği | `comparison/report/report-model.ts` | Birim testli |
| HTML (kaçırılmış, betiksiz, `default-src 'none'` CSP, tek dosya) | `comparison/report/render-html.ts` | Birim + e2e testli |
| DOCX (`docx`; işaret her sayfanın üst/alt bilgisinde, sayfa numarası, sabit tablo genişlikleri) | `comparison/report/render-docx.ts` | Birim + e2e testli |
| XLSX (`exceljs`; Özet + Değişiklikler sayfaları, filtre, yazdırma üst/alt bilgisinde işaret, formül enjeksiyonu koruması) | `comparison/report/render-xlsx.ts` | Birim + e2e testli |
| PDF (`pdfkit` 0.17.2 + depodaki Noto Sans; her sayfada işaret ve "Sayfa x / y") | `comparison/report/render-pdf.ts` | Birim + e2e testli |
| Servis: erişim, üretim, denetim kaydı, geçmiş | `comparison/report/comparison-report.service.ts` | e2e testli |
| Uçlar: `GET /document-comparisons/:id/report?format=pdf\|docx\|xlsx\|html`, `GET /document-comparisons/:id/reports` (`document:compare` + `document:report:export`) | `comparison/comparison.controller.ts`, `comparison.dto.ts` | e2e testli |
| Arayüz: sonuç ekranında "Rapor" paneli (4 biçim, geçmiş tablosu, SHA-256, yetki yoksa açıklama). Yöntem satırı artık hibrit karşılaştırmayı doğru gösteriyor | `app/(dashboard)/documents/compare/[id]/page.tsx`, `lib/documents-api.ts` | Tarayıcıda doğrulandı |
| Yazı tipi: Noto Sans Regular/Bold (OFL), kaynak ve lisans | `backend/assets/fonts/` | ~1,2 MB (iki dosya) |
| Docker: üretim imajına `assets/` kopyalanır | `backend/Dockerfile` | İmaj henüz derlenmedi (canlıya alma adımında) |

## Rapor içeriği

- **Başlık bilgileri:** kod, kaynak/hedef etiketi, gizlilik sınıfı, yöntem (deterministik / hibrit), oluşturan, oluşturma/tamamlanma zamanı, raporu alan, rapor zamanı (Türkiye saati).
- **Gizlilik işareti** ("GİZLİLİK SINIFI: KURUM İÇİ" vb.): PDF ve DOCX'te her sayfanın üst ve alt bilgisinde; HTML'de sayfa başı ve sonunda; XLSX'te her sayfanın ilk satırında ve yazdırma üst/alt bilgisinde.
- **Özet:** değişen/eklenen/silinen/yeri değişen/değişmeyen sayıları, bölüm sayıları, metin benzerliği, değerlendirilen değişiklik oranı. **Sinyaller:** türe göre sayı.
- **Değişiklikler** (değişmeyen bölümler hariç; numara ekrandaki ile aynı): tür, konum, önce/sonra metni, benzerlik, sinyaller ve ayrıntısı (ör. `30 gün → 15 iş günü`), kullanıcı değerlendirmesi, değerlendiren ve not.
- **AI:** tamamlanmış analiz varsa model, kurum içi/harici, gönderilen/gönderilmeyen değişiklik, maskelenen kişisel veri sayısı, reddedilen model çıktısı, AI özeti ve değişiklik başına öneri (önem, kategori, açıklama, dayanak + "metinde bulundu" / "**bulunamadı**" uyarısı). Hepsi **öneri** olarak etiketlenir. Analiz yoksa nedeni yazılır: Gizli/Çok Gizli (hiçbir modele gönderilmez), başarısız (hata metni), sürüyor ya da hiç başlatılmadı.
- Geçici dosyanın saklama süresi dolup metinler silindiyse not düşülür.
- **Sınırlar:** en fazla 1.500 değişiklik, taraf başına 6.000 karakter. Aşılırsa raporda kaç değişikliğin alınmadığı / kaç metnin kısaltıldığı yazılır.

## Güvenlik ve uyum

- **Erişim karşılaştırmanın kendisiyle aynıdır:** yalnız oluşturan; sınıf tavanı; sürüm taraflarında güncel doküman erişimi (`ComparisonService.loadOwned`). Başkasının karşılaştırması 404, izin yoksa 403. Tamamlanmamış karşılaştırmanın raporu alınamaz (400).
- **Rapor dosyası sunucuda saklanmaz;** her indirmede yeniden üretilir. Her indirme `DOCUMENT_COMPARE_REPORT_EXPORT` denetim kaydı olur: biçim, dosya adı, boyut, **SHA-256**, sınıf, değişiklik sayısı, AI içerip içermediği. İçerik kayda yazılmaz. Bu salt okuma olayı (iş verisi değişmez) olduğu için ayrı yazılır (CLAUDE.md istisnası).
- **Rapor geçmişi** bu denetim kayıtlarından okunur (son 50). SHA-256, dağıtılmış bir rapor dosyasının sistemden çıkan dosya olup olmadığını doğrulamaya yarar.
- **HTML:** tüm dinamik değerler kaçırılır; betik ve dış kaynak yok; belge içi CSP `default-src 'none'; style-src 'unsafe-inline'`.
- **XLSX:** `= + - @`, sekme veya satır başı ile başlayan hücreler `'` ile öne eklenir; dosyada formül yok (CSV'ye dönüştürülse de çalışmaz).
- **PDF:** yerleşik Helvetica Türkçe karakterleri desteklemediği için Noto Sans gömülür; yazı tipi yoksa üretim açık hatayla durur (500, "Rapor dosyası üretilemedi"; ayrıntı yalnız sunucu günlüğünde). Noto Sans'ta olmayan rapor sembolleri (→ ✓ ▲ ▼) ASCII karşılığıyla çizilir.
- Yanıt başlıkları: `attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`.

## Neden pdfkit 0.17.2

İlk denemede kurulan pdfkit 0.21, yalnız ESM olan `fontkit@3`'e bağlı. Üretim imajı `node:20-alpine` (CommonJS `require` ile ESM yüklemesi sürüme bağlı) ve Jest bunu yükleyemiyor. 0.17.2, CommonJS `fontkit@2` kullanıyor; sürüm bu yüzden **tam olarak** sabitlendi (`"pdfkit": "0.17.2"`). Yükseltme, Node 22+ imajı ve ESM uyumlu test yapılandırmasıyla birlikte düşünülmeli.

## Test sonuçları

- `comparison/report/comparison-report.spec.ts`: **10/10**. Model (etiketler, sinyal ayrıntısı, değerlendirme, AI önerisi ve alıntı doğrulaması, AI yoksa neden, Gizli sınıf, başarısız AI, sınırlar, içeriği silinmiş karşılaştırma, ekran numarası, hücre temizliği). HTML kaçırma ve CSP. XLSX geri okunur: formül yok, enjeksiyon metni ön ekli, üst bilgide işaret. DOCX geri okunur: Türkçe metin ve AI önerisi; üst/alt bilgi XML'inde işaret; sabit tablo ızgarası. PDF geri okunur (pdf-parse): 40 değişiklikle çok sayfa, **her sayfada işaret**, Türkçe büyük/küçük harf, sayfa numarası. Glif yedekleri. Yazı tipi yoksa hata.
- `test/documents-comparison-report.e2e-spec.ts`: **3/3**. Dört biçim üretilir ve geri okunur; başlıklar; değerlendirme notu raporda; denetim kaydı sırası, boyut ve SHA-256 indirilen dosyayla aynı, içerik kayıtta yok; geçmiş sırası ve etiketleri. Yetkisiz 403, başkasının karşılaştırması 404, geçersiz biçim 400, bu durumlarda denetim kaydı yok. Gizli karşılaştırmada "GİZLİ" işareti ve AI gönderilmeme nedeni.
- Tüm backend birim testleri: **794 geçti** (1 atlandı). e2e: **381 geçti** (5 atlandı, 40 paket). Typecheck temiz; lint değişen dosyalarda 0 hata (`test/*.js` dosyalarındaki 3 ayrıştırma hatası önceden vardı, bu işle ilgisiz). Frontend lint 0 hata.
- **Tarayıcı (izole yığın, grc_verify, yerel sahte AI sunucusu, gerçek model yok):** sonuç ekranında Rapor paneli; PDF/DOCX/XLSX/HTML indirildi, bildirim çıktı, geçmiş 4 satırı boyut ve SHA-256 ile listeledi. İndirilen PDF ve DOCX sayfa görüntüsüne çevrilip incelendi. Bu inceleme iki sorunu yakaladı ve düzeltildi: PDF'te "→" kutu olarak çıkıyordu; DOCX tabloları yüzde genişlik yüzünden bazı görüntüleyicilerde çöküyordu. Sahte AI analizinden sonra alınan raporda AI bölümü (model, kurum içi, 2 e-posta maskelendi) ve değişiklik başına öneriler yer aldı.

## Bilinçli sınırlar / henüz yok

- Rapor şablonu kurumsal logo/kapak içermiyor. Kurum kimliği istenirse ayrı iş.
- Doküman metninde Noto Sans'ın kapsamadığı yazı sistemleri (ör. CJK) PDF'te kutu olarak görünebilir. DOCX/XLSX/HTML'de görünmez çünkü orada görüntüleyicinin yazı tipi kullanılır.
- macOS Önizleme (QuickLook), DOCX'teki sabit tablo genişliğini tam uygulamıyor (kısa tablolar daralıyor). Word sabit yerleşimi uygular. Word ile görsel kontrol bu ortamda yapılamadı.
- Çapraz kaynak kurulumunda (`FRONTEND_URL` ≠ API kaynağı) tarayıcı `Content-Disposition` başlığını okuyamaz. Arayüz bu durumda aynı dosya adını kendisi üretir.
- Raporlar tek tek indirilir. Toplu/zamanlanmış rapor yok.
- e2e testinde PDF metni okunmaz (pdfjs, Jest e2e yapılandırmasında VM modülleri ister); PDF metni ve her sayfadaki işaret birim testinde (`npm test`, bayraklı) doğrulanır. `docx` statik içe aktarılır (dinamik `import()` Jest e2e'de çalışmıyordu).

## Canlıya alma

Migration yok. Yedek → `docker compose build backend frontend && docker compose up -d backend frontend`. İmaj `assets/fonts` içermeli (Dockerfile güncellendi). Kontrol: canlıda PDF raporu bir kez alınıp açılmalı. `document:report:export` izni katalogda vardı (Aşama 1). Rollere `migrate-document-permissions` ile dağıtıldı; yeni izin yok.
