# Uygulama içi doküman görüntüleme

Tarih: 2026-12-04 · Dal: `feat/dokuman-goruntuleme` (Aşama 4 dalının üzerine)

Doküman detayında **Görüntüle** düğmesi (başlıkta ve her sürüm satırında) ve **Görüntüle** sekmesi. Sekmede iki görünüm var: **Belge görünümü** (varsayılan) ve daha önceki **Metin bölümleri**.

| Tür | Görünüm | Not |
|---|---|---|
| PDF | Tarayıcının kendi PDF görüntüleyicisi (blob, uygulama içinde) | `document:download` gerekir; yoksa metin görünümüne yönlendirilir |
| DOCX | Sayfa görünümü: başlıklar (styles.xml), hizalama, kalın/italik/altı-üstü çizili, numaralı/madde imli listeler, tablolar (yatay/dikey birleştirme) | Görseller, şekiller, metin kutuları, üst/alt bilgi, dipnotlar gösterilmez (ekranda yazar) |
| XLSX | Sayfa sekmeleri + hücre tablosu (formül sonuç değeri) | İlk 20 sayfa, sayfa başına 500 dolu satır, 50 sütun |
| CSV | Tablo (`,` / `;` ayraç tespiti) | 500 satır |
| PPTX | Slayt slayt başlık + metin | Görsel/yerleşim yok |
| TXT / MD | Düz metin / başlık-liste | 20.000 satır |

## Güvenlik

- Dosya HTML'e çevrilmez; backend yapısal JSON üretir (`extraction/doc-preview.ts`), arayüz React öğeleriyle çizer — `dangerouslySetInnerHTML` yok, yeni kütüphane yok.
- Yalnız virüs taramasından temiz geçmiş sürüm gösterilir; erişim kuralları indirme ile aynı (`documentViewWhere`).
- Biçimli görünüm `document:view` ile (içerik, var olan metin görünümüyle aynı); PDF baytları ayrı uçtan `document:download` ile, `Content-Disposition: inline`, `nosniff`, `no-store`.
- Her içerik gösterimi denetim kaydına `DOCUMENT_PREVIEW` (sürüm, biçim) olarak yazılır.
- Kesme sınırları (blok, karakter, satır, sütun) büyük dosyada yanıtı sınırlar; kesildiğinde ekranda yazar.

## Uçlar

- `GET /documents/:id/versions/:versionId/preview` → `{ versionId, versionNo, fileName, canOpenOriginal, preview }`
- `GET /documents/:id/versions/:versionId/preview/file` → PDF (yalnız PDF)

## Testler

- Birim `extraction/doc-preview.spec.ts` (9): başlık/biçim/değişiklik izi, listeler, tablolar ve birleştirme, iç içe öğe ayırma, sınırlar, CSV/MD.
- e2e `test/documents-preview.e2e-spec.ts` (3): tarama öncesi 409, Word görünümü + denetim kaydı, erişimsiz 404, PDF inline + izin, CSV/MD.
- Tarayıcı (izole yığın): Word, PDF ve Excel örnek dokümanları görüntülendi.
