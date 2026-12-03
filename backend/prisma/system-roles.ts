/**
 * Sistem rollerinin VARSAYILAN izinleri. seed-system.ts eksik rolleri bununla oluşturur;
 * mevcut rolleri EZMEZ (bkz. seed-system.plan.ts). access-scope-dry-run.ts DB ile farkı raporlar.
 */
// Uygulamanın kullandığı 7 rol (5 çekirdek + 2 IKS — seed-roles.ts ile aynı liste,
// idempotent upsert olduğu için burada birleştirmek güvenli).
export const SYSTEM_ROLES: { name: string; description?: string; permissions: string[] }[] = [
    { name: 'SYSTEM_ADMIN', description: 'Sistem Yöneticisi — tüm yetkiler', permissions: ['*'] },
    {
        name: 'RISK_CONTROL_MANAGER', description: 'Risk ve Kontrol Yöneticisi',
        permissions: [
            'dashboard:view',
            'finding:view', 'finding:create', 'finding:update', 'finding:delete', 'action:*', 'control:*',
            'report:view', 'report:export', 'report:org',
            // Kayıt kapsamı (kurum geneli) ve kanıt erişimi — report:org'dan AYRI izinler.
            'scope:org', 'evidence:view',
            // Risk modülü: oluşturma/düzenleme/değerlendirme (backend risk uçları bu role açık;
            // arayüz izinle aynı hizada olsun — 2026-11 kararı). risk:sim:* bunu kapsar.
            'risk:*',
            // Riskin direktörlüğünü değiştirmek erişimi etkiler → ayrı izin + denetim kaydı.
            'risk:directorate:change',
            'ai:view', 'ai:run', 'ai:accept', 'ai:review', 'ai:admin',
            // Doğal dil sorgu + kaynak gizlilik seviyesi (rol adı yerine izin): RCM tüm seviyeleri görür.
            'ai:query', 'ai:source:restricted', 'ai:source:confidential',
            // Doküman Yönetimi (2026-12) — tüm yetkiler (gizlilik sınıfları dahil).
            'document:*',
        ],
    },
    {
        // AUDITOR varsayılanı SCOPED raporlar: kendi denetim görevi kapsamındaki
        // kayıtları görüntüler/dışa aktarır. Kurum geneli özet (report:org) ROL'den
        // gelmez — gerektiğinde yetkili yönetici açıkça ekler.
        name: 'AUDITOR', description: 'Denetçi',
        permissions: [
            'dashboard:view',
            'finding:view', 'finding:create', 'finding:delete:own', 'action:view', 'action:create', 'control:view', 'control:test',
            'report:view', 'report:export',
            // Merkezi iç kontrol: kurum geneli KAYIT kapsamı. Kurum geneli RAPOR (report:org)
            // ve yazma/onay/export izinleri bundan bağımsızdır.
            'scope:org', 'evidence:view',
            'ai:view', 'ai:run', 'ai:accept',
            'ai:query', 'ai:source:restricted',
            'document:view', 'document:create', 'document:edit', 'document:download', 'document:compare',
            'document:compare:ai', 'document:report:export', 'document:link', 'document:classified:confidential',
        ],
    },
    // Risk modülünde kurum geneli; test/bulgu/aksiyon/takipte birim + doğrudan atama.
    // risk:view olmadan Risk Yönetimi menüsü açılmaz (2026-12 düzeltmesi); envantere aktarma (risk:sim:transfer) varsayılan değil.
    { name: 'RISK_ANALYST', description: 'Risk Analisti', permissions: ['dashboard:view', 'finding:view', 'control:view', 'risk:view', 'risk:sim:view', 'risk:sim:create', 'risk:sim:edit', 'scope:org:risk', 'evidence:view', 'ai:query', 'document:view', 'document:download'] },
    // AUDITEE (denetlenen birim): yalnızca kendisine atanmış kayıtların raporları.
    // Kurum geneli özet / dışa aktarma KAPALI.
    // Kapsam: DirectorateMembership birimleri + doğrudan atanan işler (çoklu üyelik yönetici yetkisi VERMEZ).
    // control:view = Kontrol Havuzu ana verisi; düzenleme, plan uygulama, diğer birimlerin
    // test/bulgu/aksiyonları veya kanıt indirme yetkisi VERMEZ (bunlar kendi politikasından geçer).
    { name: 'AUDITEE', description: 'Denetlenen Birim', permissions: ['dashboard:view', 'finding:view', 'action:view', 'action:update', 'report:view', 'evidence:view', 'control:view', 'document:view', 'document:download'] },
    // Salt okunur, birim kapsamı. Export ve kanıt indirme bu rolden TÜRETİLMEZ (ayrı izin gerekir).
    // VIEWER (Görüntüleyici) 2026-12'de kaldırıldı (kullanıcısı yoktu); gerekirse özel rol olarak oluşturulur.
    {
        name: 'IKS_EMPLOYEE', description: 'İç Kontrol Sistemi Çalışanı',
        permissions: ['dashboard:view', 'control:view', 'finding:view', 'action:view', 'test:execute', 'ai:query', 'document:view', 'document:download'],
    },
    {
        name: 'IKS_MANAGER', description: 'İç Kontrol Sistemi Yöneticisi',
        permissions: [
            'dashboard:view', 'control:view', 'finding:view', 'action:view', 'test:execute',
            'finding:update', 'finding:create', 'action:update', 'action:create', 'report:view',
            // Önceden rol adıyla veriliyordu (AI_EVAL_ROLES/AI_QUERY_ROLES + KISITLI seviye): izin karşılıkları.
            'ai:run', 'ai:query', 'ai:source:restricted',
            'document:view', 'document:create', 'document:edit', 'document:download', 'document:compare',
            'document:compare:ai', 'document:report:export',
        ],
    },
];

