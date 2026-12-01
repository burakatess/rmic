# Süreç Senaryo Testi — Kontrol → Yıllık Plan → Test → Bulgu → Aksiyon → Takip (2026-12-01)

**Ortam:** Canlı `grc_db`'nin temizlenmiş kopyası (`grc_verify`, 127.0.0.1:55432) + izole backend :3005. Canlıya test verisi yazılmadı.
Kayıt kapsamı (`RECORD_SCOPE_ENFORCEMENT`) canlıyla aynı: **kapalı**.
**Yöntem:** `manual-control-to-followup-checklist.md` senaryoları API üzerinden, gerçek kullanıcı rolleriyle (burak, mgr1/mgr2, aud1/test3, birim/test4, ana1).
**Kapsam dışı:** Arayüz katmanı (düğme görünürlüğü), kanıt dosyası yükleme (KT-02), Excel çıktısı, haftalık sıklık.

**Sonuç:** 126 kontrol noktası; ~110 GEÇTİ. Aşağıdaki maddeler KALDI veya KARAR GEREKLİ.

## KALDI — Hatalar

> **Güncelleme (2026-12-01):** 1, 3, 4 ve 5 numaralı maddeler düzeltildi → **GEÇTİ**. Kanıt: `backend/test/process-gaps-2026-12.e2e-spec.ts` (düzeltme öncesi 4/4 kaldı, sonrası 4/4 geçti), `control-test-capabilities.spec.ts`, `actions.service.spec.ts`. Tüm e2e 314/314, birim 695/695. Önizleme uyarısı tarayıcıda doğrulandı. 6–9 açık.
>
> **Madde 6–9 (2026-12-01):** düzeltildi → **GEÇTİ**. 6: yeni/değişen aksiyon termini ve süre uzatma bugünden önce olamaz (gecikmiş aksiyonun termini değişmedikçe düzenleme serbest). 7: mutabakat adımları `FINDING_RECONCILIATION_SUBMIT / _RESPONSE / _RETURN / _APPROVE` olay adlarıyla yazılır, denetim izi ekranında Türkçe etiketli. 8: atanmamış onaycı ve kendi testini onaylayan 403 alır. 9: onaylanacak değişikliği olmayan plan onaya gönderilemez (`ANNUAL_PLAN_EMPTY`). Kanıt: `process-gaps-2026-12.e2e-spec.ts` 6–8, `annual-plan-lifecycle.e2e-spec.ts` (düzeltme öncesi 4/4 kaldı). E2E 318/318, birim 695/695.
>
> **Madde 2 (2026-12-01):** Kayıt kapsamı canlıda **açıldı** (`docker-compose.yml` `RECORD_SCOPE_ENFORCEMENT=true`). Önce hedefli izin geçişi uygulandı (AUDITOR `scope:org`, `evidence:view`, `finding:delete:own`; AUDITEE `evidence:view`, `control:view`; RISK_ANALYST `evidence:view`; RCM `finding:delete`). Birim üyelikleri: test4 → BT Ağ Yönetimi, Selin Doğan → Bilgi Güvenliği. Kopyada 18 görünürlük senaryosu geçti (üye birim kendi direktörlüğünü görür; başka birim yalnız kendisine atanan aksiyonu görür; TASLAK bulgu birime kapalı; denetçi/yönetici kurum geneli; risk analisti yalnız risk). Yedek: `grc_db_20261201_145401`.

| # | Önem | Senaryo | Bulgu | Kanıt |
|---|---|---|---|---|
| 1 | Yüksek | KT-01 | **Atanmamış kişi başkasının kontrol testini yürütebiliyor.** Test3 (denetçi), Mehmet Demir'e atanmış BTK.9999 M09 görevini başlattı, taslağını kaydetti ve tamamladı. Fatma Kaya (yönetici) da atanmadığı M06 görevini başlattı. Yalnız 2. kontrolcü engelleniyor. | `controls.service.ts` `startTest` / `saveDraft` / `completeTest` yalnız `assertNotChecker` çağırıyor; `assigneeId` kontrolü yok. start=200, draft=200, complete=200. |
| 2 | Yüksek (yapılandırma) | Erişim | **Denetlenen birim tüm birimlerin bulgu ve aksiyonlarını görüyor.** Selin Doğan, Test4'e ait aksiyonu ve tüm bulgu listesini açabildi. Canlıda kayıt kapsamı kapalı (`RECORD_SCOPE_ENFORCEMENT=false`). Kapsam açılırsa da `DirectorateMembership` tablosu boş (0 kayıt) olduğundan hiçbir denetçi plana atanamıyor ("kontrolün direktörlüğü üzerinde kayıt kapsamı yok"). | GET `/findings` 200, GET `/actions/<başkasının>` 200. |
| 3 | Orta | YP-04/05 | **Geçmiş dönem görevleri tutarsız.** İlk uygulamada geçmiş dönemler atlanıyor (Aralık'ta 3 aylık kontrol için yalnız M12). Uygulanmış planda referans ayı değiştirilince **tüm** dönemler oluşuyor (M03, M06, M09 da). Bu görevler açılır açılmaz gecikmiş görünüyor (5 gecikmiş görev). | `annual-plan.service.ts` ekleme yolu `computePeriodsForScope(..., false)`; değişiklik yolu filtrelemiyor. |
| 4 | Orta | YP-01 | **Önizleme, görev oluşmayacak kontrolü uyarmıyor.** Aralık'ta 2026 planına alınan 3 aylık (referans Şubat/Ocak) ve yıllık (Kasım) kontroller kapsamda görünüyor ama 0 görev oluşuyor. Önizleme `periodCount: 0` döndürüyor, uyarı yok. | 5 kontrol kapsama alındı, 1 görev oluştu. |
| 5 | Orta | A-04 | **Onaylanmamış aksiyon planı tamamlanabiliyor.** Aksiyon sahibi (denetlenen birim), aksiyon TASLAK durumdayken (onaya gönderilmemiş) "Tamamla" yapabildi → `COMPLETED / TASLAK`. | POST `/actions/:id/complete` 201. |
| 6 | Düşük | A-02 | Geçmiş tarihli termin ile aksiyon açılabiliyor. | `dueDate` = bugün −10 gün → 201. |
| 7 | Düşük | Denetim izi | Bulgu oluşturma ve mutabakat adımları (gönder, İKS onayına gönder, onay, geri gönder) denetim izine genel `UPDATE` olarak yazılıyor. SIEM'de ayırt edilemez. Kapanış/yeniden açma doğru adlandırılmış (`FINDING_CLOSURE_SUBMIT`, `CLOSE`, `REOPEN`). | Bulgu izi: `CREATE,UPDATE,UPDATE,UPDATE,FINDING_CLOSURE_SUBMIT,CLOSE,REOPEN,CLOSE`. |
| 8 | Düşük | KT-04 | Atanmamış yöneticinin test onayı 403 yerine 400 dönüyor ("Bu test size atanmış bir onay değil"). Etki yok, durum kodu tutarsız. | |
| 9 | Düşük | YP | Hiç kontrol içermeyen plan onaya gönderilip onaylanıp uygulanabiliyor. | 0 değişiklikle `applied: true`. |

## KARAR GEREKLİ

| # | Konu | Mevcut davranış | Tutarsızlık |
|---|---|---|---|
| D1 | Bulgu kapanış onayı | Atanmış 2. kontrolcü **veya herhangi bir yönetici** onaylayabiliyor (kodda bilinçli: `assertClosureDecider`). | Takip onayında yalnız atanmış 2. kontrolcü onaylayabiliyor (admin bile 403). |
| D2 | Yeniden açma | Kapalı bulgu "Kapanışa hazır"a (PENDING_REVIEW) döner. | Checklist K-03 "IN_PROGRESS" bekliyor. Yeni aksiyon eklenince Devam Ediyor'a geçiyor. |
| D3 | Takibin oluşma anı | Takip, aksiyon planı **onaylanınca** oluşuyor (aksiyon açılınca değil). | Checklist A-01 "aksiyonla birlikte otomatik takip" diyor. Doküman güncellenmeli. |

## GEÇTİ — Öne çıkanlar

- **Yıllık plan:**
  - Aynı kişi kontrolcü + 2. kontrolcü olamıyor; denetlenen birim / risk analisti atanamıyor; denetçi plan yazamıyor.
  - Eski revizyonla gönderim 409.
  - Onaysız plan uygulanmıyor; gönderen kendi planını onaylayamıyor.
  - Tekrar uygulamada mükerrer görev yok.
  - 2027 değişikliği 2026'yı etkilemiyor; sıklık yıl bazlı.
- **Kontrol testi:**
  - Taslak korunuyor (Türkçe karakter dahil); eski `contentVersion` 409.
  - Bulgu Yok → TAMAMLANDI → geri gönderme (gerekçe zorunlu) → düzelt → ONAYLANDI → kontrol EFFECTIVE.
  - Onaylı test kilitli; final iptal yalnız admin, özet geri dönüyor.
  - Bulgu Var için bulgu zorunlu; başka kontrolün bulgusu referanslanamıyor; aynı kontrolün açık bulgusu gerekçeyle referanslanıyor; plansız test oluşturuluyor.
- **Bulgu / mutabakat:**
  - MEDIUM reddediliyor; birim bulgu açamıyor; olmayan kontrol 400.
  - Aşama atlanamıyor; gönderen kendi mutabakatını onaylayamıyor; geri gönder → tekrar gönder → onay.
- **Aksiyon:**
  - Benzersiz `A-YYYY-NNNN-NN` numarası; hedef tarih en geç termin.
  - Gerekçeli termin uzatma aksiyonu ve bulgu hedefini taşıyor; başkasının aksiyonu uzatılamıyor.
  - Silme talebi → başka kişinin onayı.
- **Takip:**
  - Birim değerlendiremiyor; kendi değerlendirmesini ve atanmamış admin onaylayamıyor.
  - Ret → düzelt → onay; tekrarlı onay yan etkisiz.
  - Yeterli → aksiyon KAPATILDI, bulgu KISMEN_KAPATILDI.
  - Erteleme: tarih zorunlu, geçmiş tarih red, onayda termin taşınıyor.
  - Yeni aksiyon gerekli → eksik bilgi red, yeni aksiyon oluşuyor.
- **Kapanış:**
  - Aksiyonsuz / açık aksiyonlu / takibi onaylanmamış bulgu kapanışa gönderilemiyor; gerekçe zorunlu.
  - Değerlendirmedeki ve kapalı bulgu düzenlenemiyor; kapalıya aksiyon eklenemiyor; `closedDate` değiştirilemiyor.
  - Yeniden açma gerekçeli ve yalnız yönetici; ikinci kapanış çalışıyor.
- **İptal:** Silme talebini açan onaylayamıyor; iptalde açık aksiyon ve takipler IPTAL oluyor, iptal bulguya aksiyon eklenemiyor.

## Kendi testiniz için not

Bugün (Aralık 2026) 2026 planı uygularsanız yalnız Aralık dönemine görev düşer. 3 aylık / yıllık kontrollerde **referans ayı Aralık** seçin veya **2027** planını kullanın; aksi halde kontrol kapsamda görünür ama görevi olmaz (madde 4).

---

# Arayüz Senaryo Testi (tarayıcı, 2026-12-01)

**Ortam:** Canlı verinin kopyası (`grc_verify`) + izole backend :3005 + izole frontend :3002 (üretim derlemesi), kayıt kapsamı **açık**, canlıdaki aktif/pasif kullanıcılar ve birim üyelikleri birebir.
**Akış:** giriş → yıllık plan (kapsama alma, atama, önizleme, onaya gönderme, onay, uygulama) → kontrol testi (başlatma, otomatik kayıt, kanıt yükleme, tamamlama, geri gönderme, düzeltme, onay) → testten bulgu → mutabakat (gönder, birim cevabı, onay) → aksiyon planı onayı → birim kullanıcısının aksiyonu tamamlaması → takip değerlendirmesi ve onayı → kapanış önerisi ve onayı. Roller: Ahmet Yılmaz, test2 (yönetici), Mehmet Demir, test3 (denetçi), test4 (denetlenen birim), Burak Ateş (admin).

## Arayüzde bulunan ve DÜZELTİLEN hatalar

| # | Bulgu | Düzeltme | Kanıt |
|---|---|---|---|
| UI-1 | Atanmamış denetçi başkasının testinde "Başlat" düğmesini görüyordu (iş akışı çubuğu yalnız izne bakıyordu; arka uç zaten engelliyordu). | `workflow.service.ts` öneri kuralı atanan kişiyi de kontrol eder. | e2e `UI-1`; tarayıcıda düğme kayboldu. |
| UI-2 | **Atanmamış denetçi başkasının testine kanıt ekleyebiliyor / silebiliyordu**; onay bekleyen testin kanıtı da değişebiliyordu. | Kanıt ekle/düzenle/sil yalnız atanmış kontrolcü ve yürütülen testte (`assertEvidenceEditable`); arayüzde kanıt alanı kapalı + açıklama. | e2e `UI-2`; tarayıcıda alan kapalı. |
| UI-3 | Aksiyon sahibi için **termin uzatma ekranı yoktu** (API vardı, arayüz yoktu); API geriye "uzatma"ya da izin veriyordu. | Aksiyon sayfasına "Termin Uzat" penceresi (tarih + zorunlu gerekçe); arka uçta yeni termin mevcut terminden sonra olmalı. | e2e `UI-3`; tarayıcıda 21.12 → 10.01 uzatıldı, takip planı birlikte taşındı. |
| UI-4 | Panoda aksiyon sahibine takip "Takibi değerlendir" olarak görünüyordu (yapamayacağı iş); bağlantı listeye gidiyordu. | Etiket bakana göre: değerlendiren / 2. kontrolcü / "İç kontrol değerlendirmesini bekle"; bağlantı takip detayına. | e2e `UI-4`; tarayıcıda doğrulandı. |
| UI-5 | Birim cevabı boşken hata "birimCevabi should not be empty" (İngilizce, teknik); termin uzatma gerekçesi hatası İngilizce. | Türkçe mesajlar. | — |

## Arayüzde bulunan, AÇIK kalanlar

> **Güncelleme (2026-12-01):** U-1–U-4 düzeltildi → **GEÇTİ**.
> - U-1: kimlik uçlarındaki 401 yönlendirme yerine mesaj olarak gösterilir (şifre değiştirmede yenile→tekrar dene döngüsü de kapandı); giriş hatası Türkçe.
> - U-2: `docker-compose.yml` `NEXT_PUBLIC_SHOW_DEMO_LOGIN: "false"`.
> - U-3: pasif kullanıcı aksiyon sorumlusu yapılamaz (5 yazma yolu); seçim listeleri yalnız aktif kullanıcı; `/findings/new` sayfasındaki sabit örnek isimler gerçek kullanıcılarla değiştirildi.
> - U-4: plan ekranı ve iş yükü yalnız gerçekte görevi olan/olacak dönemleri sayar (Aralık'ta 17 → 3).
> - Kanıt: `process-gaps-2026-12.e2e-spec.ts` U-1/U-3/U-4 (öncesi 3/3 kaldı). E2E 323/323, birim 695/695. Tarayıcıda doğrulandı.
>
> **Güncelleme (2026-12-01):** U-6–U-10 düzeltildi → **GEÇTİ** (tarayıcıda doğrulandı; E2E 323/323, birim 695/695).
> - U-6: iş akışı çubuğundaki her "Onayla" türüne özel açıklamalı onay penceresi açar.
> - U-7: üst çubuk ve onay kutusunda Türkçe rol adı (`lib/role-labels.ts`); takip sayfasında `COMPLETED` → "Tamamlandı".
> - U-8: plan gönderene "Onaydan Geri Çek"; onay bekleyen/onaylı planda rozet durum adını gösterir.
> - U-9: test adımlarında çift numara yok; "Önem Derecesi" zorunlu alanlar bölümünde; kanıt yanıtı yükleyeni içerir.
> - U-10: onay penceresi adım gözlemlerini gösterir; Talepler & Onaylar bekleyen işi olan ilk sekmeyle açılır; süreç olaylarının denetim izi etiketleri Türkçe.
> - Not: canlıda BTK.9997, 9998, 9999 kontrollerinin test adımları boş (veri eksikliği; onay penceresinde gözlem listesi bu yüzden çıkmaz).

| # | Önem | Bulgu |
|---|---|---|
| U-1 | Orta | **Hatalı şifrede hata mesajı görünmüyor**: 401 genel "oturum doldu" yönlendirmesine düşüp giriş sayfası yeniden yükleniyor (`lib/api.ts`). |
| U-2 | Orta (güvenlik) | Giriş ekranında "Hızlı Demo Erişimi" kutusu demo hesapları ve ortak şifreyi gösteriyor; canlı `docker-compose.yml`'de `NEXT_PUBLIC_SHOW_DEMO_LOGIN: "true"`. |
| U-3 | Orta | **Pasif kullanıcılar aksiyon sorumlusu seçilebiliyor** (Fatma Kaya, Emre Arslan, Selin Doğan listede; arka uç da yalnız varlık kontrol ediyor). |
| U-4 | Orta | Yıllık plan ekranı "Planlanan Test / Toplam Task" sayılarında geçmiş dönemleri de sayıyor (17 gösteriyor, gerçekte 3 görev oluştu) — önizleme doğru, ekran yanıltıcı. |
| U-5 | Karar | Bulgu formu en az 1 aksiyonu zorunlu tutuyor; API ve süreç akışı aksiyonu mutabakat sonrası öngörüyor. |
| U-6 | Düşük | Test ve takip onayı tek tıkla, onay penceresi olmadan yapılıyor (aksiyon ve kapanış onayında pencere var). |
| U-7 | Düşük | Rol ham kodla görünüyor (üst çubukta "RISK_CONTROL_MANAGER", "AUDITEE"; onay kutusundaki "Rol" kartı); takip sayfasında aksiyon durumu "COMPLETED". |
| U-8 | Düşük | Plan gönderen kişi kendi planına "Değişiklik İste" görüyor (fiilen geri çekme; etiket yanıltıcı). Onay bekleyen planda durum rozeti "Değişiklik Var". |
| U-9 | Düşük | Test adımları çift numaralı ("1. 1. …"); "Önem Derecesi *" zorunlu ama "İsteğe Bağlı Alanlar" bölümünde; kanıt yükleyen ilk anda "Bilinmiyor". |
| U-10 | Düşük | Onay penceresi (Talepler & Onaylar) adım gözlemlerini ve kanıt dosyalarını göstermiyor; onaycı test sayfasına ayrıca gitmeli. Varsayılan sekme boş sekmeyle açılıyor. Denetim izinde bazı olaylar (`ACTION_APPROVE`, `ACTION_SUBMIT`) ham kodla. |

## Arayüzde GEÇEN akışlar (özet)

Giriş; yıllık plan kapsama alma, kontrolcü listeleri (pasif/yetkisiz kişiler yok), önizleme (3 görev doğru), gönderen kendi planını onaylayamaz, onay notu, uygulama; test otomatik kayıt (Türkçe karakter dahil), izin verilmeyen dosya reddi, geri gönderme gerekçesi zorunlu, gerekçe bandı ve bildirim, yeniden onay, atanmamış yöneticide "Onayla" yok; testten bulgu (boş form, geçmiş termin reddi, yarım kayıt oluşmuyor); mutabakat adımları ve gönderende onay düğmesi yok; aksiyon planı onayı; birim kullanıcısı yalnız kendi işini görüyor ve tamamlıyor; takip "Yeterli" → onay → aksiyon kapandı; kapanış önerisi (gerekçe zorunlu) → onay → bulgu kapandı, düzenleme kapandı. E2E 320/320, birim 695/695.
