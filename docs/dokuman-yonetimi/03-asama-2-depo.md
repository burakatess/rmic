# Aşama 2 — Doküman Deposu arayüzü ve yayın onayı yaşam döngüsü

Tarih: 2026-12-04 · Dal: `feat/dokuman-yonetimi-2` · Önkoşul: Aşama 1 (PR #45, birleşti)

## Teslim edilenler

| Bileşen | Dosya | Durum |
|---|---|---|
| Migration: yaşam döngüsü alanları (gönderen/onaylayan/reddeden/arşivleyen + tarih/not/gerekçe, yayımlanan sürüm no) + geri alma | `prisma/migrations/20261207100000_document_lifecycle/` | Yalnız `ADD COLUMN` + `ON DELETE SET NULL` FK; mevcut veriye dokunmaz. Test DB'de uygulandı, drift = 0 |
| Yaşam döngüsü servisi + uçlar | `document-lifecycle.service.ts`, `document-lifecycle.controller.ts` | e2e testli |
| Talepler & Onaylar entegrasyonu: onay kutusu (`DOCUMENT_REVIEW`), Taleplerim (onaycılar + geri çekme), kararlar (`DOCUMENT_PUBLISHED` / `DOCUMENT_REJECTED`), bildirim zili, sayaç | `approvals.service.ts`, `notifications.service.ts`, `WorkflowApprovalsPanel.tsx`, `MyRequestsPanel.tsx` | e2e testli + tarayıcıda doğrulandı |
| Arayüz: Doküman Deposu listesi (arama, filtre, yükleme penceresi, tarayıcı durumu uyarısı, tarama sürerken kendiliğinden yenileme) | `app/(dashboard)/documents/page.tsx` | Tarayıcıda doğrulandı |
| Arayüz: doküman detayı — Genel / Sürümler / İçerik / Erişim / Geçmiş; durum bantları; yetkiye göre butonlar; yeni sürüm; bilgi düzenleme; paylaşım | `app/(dashboard)/documents/[id]/page.tsx` | Tarayıcıda doğrulandı |
| API istemcisi (multipart yükleme ilerlemeli, kimlikli indirme) | `lib/documents-api.ts`, `lib/api.ts` (`uploadMultipart`, `downloadBlob`) | — |
| Menü: “Doküman Yönetimi → Doküman Deposu” (`document:view`) | `Sidebar.tsx` | Karşılaştırma/raporlar sonraki aşamalarda eklenecek; çalışmayan bağlantı konmadı |

## Yaşam döngüsü kuralları

```
DRAFT ──gönder──▶ IN_REVIEW ──onayla──▶ PUBLISHED ──arşivle──▶ ARCHIVED
  ▲                  │  │                    │                      │
  │◀──── reddet ─────┘  │                    │ yeni sürüm           │
  │◀──── geri çek ──────┘                    ▼                      │
  │◀──────────────────────────────────── DRAFT ◀──── arşivden çıkar ┘
  └──arşivle──▶ ARCHIVED
```

- **Onay = yayın.** `APPROVED` enum değeri ileride ayrı yürürlük adımı için ayrıldı, kullanılmıyor.
- **Görev ayrılığı:** gönderen ve güncel sürümü yükleyen karar veremez (403, okunur gerekçe). Onay kuyruğu ve onaycı listesi de bu kişileri dışarıda bırakır.
- **Onaycı = `document:approve` + dokümanın gizlilik sınıfını görme yetkisi + dokümanı görebilme (sahiplik/direktörlük/paylaşım/kurum geneli kapsam).** Uygun onaycı yoksa gönderme okunur hatayla reddedilir; arayüz göndermeden önce onaycıları listeler.
- Onaya yalnız **virüs taramasından temiz geçmiş** güncel sürüm gönderilebilir. Yayın anında tekrar denetlenir.
- İncelemedeyken yeni sürüm yüklenirse doküman taslağa döner (onaylanan sürüm = incelenen sürüm). Yayımlanmış dokümana yeni sürüm yüklenince de taslağa döner; önceki yayın bilgisi (`publishedVersionNo`, `publishedAt`) korunur ve arayüzde gösterilir.
- **Onaydaki doküman silinemez** (önce geri çekilmeli); yayımlanmış doküman silinemez (önce arşiv). Silme geri alınabilir (yumuşak) ve gerekçelidir.
- Durum geçişleri `updateMany` ile **durum koşullu** yapılır; eşzamanlı ikinci karar 409/400 alır. Ana kayıt ve denetim kaydı aynı transaction'dadır.
- Denetim olayları: `DOCUMENT_SUBMIT`, `DOCUMENT_WITHDRAW`, `DOCUMENT_PUBLISH`, `DOCUMENT_REJECT`, `DOCUMENT_ARCHIVE`, `DOCUMENT_RESTORE`, `DOCUMENT_ACCESS_GRANT`, `DOCUMENT_ACCESS_REVOKE` (SIEM dışa aktarımına otomatik dahil).

## Nesne düzeyi paylaşım

Kişi veya direktörlük (biri), görüntüleme ya da düzenleme. Hedef varlığı doğrulanır (pasif/silinmiş kullanıcı 400), tekrar 409. Paylaşım gizlilik sınıfı tavanını aşmaz: kullanıcının sınıfı görme yetkisi yoksa paylaşım ona erişim vermez.

## Test sonuçları

- `test/documents-lifecycle.e2e-spec.ts`: **5/5** — gönder/ret/yeniden gönder/geri çek/yayımla, iş kutusu + Taleplerim + kararlar, görev ayrılığı (gönderen ve yükleyen), incelemede yeni sürüm, onaydaki doküman silinemez, paylaşım (kişi/direktörlük/409/400/IDOR 404), içerik ve geçmiş erişimi.
- `test/documents-foundation.e2e-spec.ts`: 11/11 (Aşama 1, gerilemesiz).
- Etkilenen modüller: maker-checker, workflow, workflow-engine, user-offboarding, atomic-writes e2e — hepsi geçti (toplam 141).
- Birim: 743 geçti, 3 atlandı. Backend/Frontend typecheck temiz, lint 0 hata.
- **Tarayıcı (izole yığın, gerçek ClamAV):** yükleme → karantina bandı → ClamAV temiz → metin/bölüm çıkarma → sayfa kendiliğinden yenilendi → onaya gönder (onaycı listesi) → gönderenin Taleplerim'i → Sistem Yöneticisi onay kutusu → onayla ve yayımla → geçmiş zaman çizelgesi → paylaşım ekleme/tekrar hatası → Türkçe tam metin arama (“stajyer” → “stajyerler”).
- İzole doğrulama veritabanında `migrate-document-permissions.ts` DRY-RUN + `--apply` + ikinci `--apply` (tek seferlik işaret: “zaten geçti”) denendi.

## Bilinçli sınırlar / henüz yok

- Karşılaştırma, yapay zekâ analizi, raporlar, kontrol/risk/bulgu bağlantıları, Genel Bakış ve Ayarlar ekranları: Aşama 3–6.
- Onay tek adımlı (bir onaycı yeterli). Çok adımlı/çoklu onay gerekirse ayrı karar.
- Yayımlanmış dokümana yeni sürüm yüklenince yayın geri alınır (taslak). Eski yayımlanmış sürümü “yürürlükte” tutup yenisini paralel onaya göndermek ayrı bir tasarım kararı gerektirir.

## Canlıya alma

Aşama 1 adımlarına ek olarak yalnız yeni migration (backend açılışında otomatik). Yedek → `docker compose build backend frontend && docker compose up -d backend frontend`. İzin geçişi (Aşama 1 notu) henüz canlıda çalıştırılmadıysa: DRY-RUN → kontrol → `--apply`.
