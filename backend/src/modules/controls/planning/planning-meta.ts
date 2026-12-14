/**
 * Planlama modülünün sözlüğü — TEK KAYNAK. Parametre Yönetimi ekranı, Excel şablonu (sütunlar, kurallar),
 * import doğrulaması ve Kullanım Rehberi / Veri Sözlüğü ekranı bu tanımları kullanır.
 */

export type ParamValueType = 'none' | 'freq' | 'depth' | 'rate' | 'difficulty' | 'number' | 'sys';

export interface ParamGroupMeta {
    code: string;
    name: string;
    category: 'Kontrol' | 'Otomasyon' | 'Organizasyon' | 'Planlama / Analiz';
    valueType: ParamValueType;
    parent?: string;
    system?: boolean; // kod eklenip silinemez (yalnız değer/ad düzenlenir)
    description: string;
}

export const PARAM_GROUPS: ParamGroupMeta[] = [
    { code: 'SIKLIK', name: 'Kontrol Sıklığı', category: 'Kontrol', valueType: 'freq', system: true,
        description: 'Kodlar sistem sıklıklarıdır (Günlük…Yıllık, Arızi). Değer: hesap tipi, periyot aralığı (ay), süre çarpanı, ikinci kontrolcü gerekli mi, dönem sonu ayı.' },
    { code: 'DERINLIK', name: 'Teknik Derinlik', category: 'Kontrol', valueType: 'depth',
        description: 'Seviye başına yıllık tek uygulama varsayılan süreleri (saat): hazırlık, uygulama, değerlendirme, ikinci kontrolcü. Kontrolde süre girilmezse seviye süresi × sıklık çarpanı kullanılır.' },
    { code: 'ALAN', name: 'Kontrol Alanı', category: 'Kontrol', valueType: 'none', description: 'Ana konu başlığı (kategori).' },
    { code: 'ALTALAN', name: 'Kontrol Alt Alanı', category: 'Kontrol', valueType: 'none', parent: 'ALAN', description: 'Ayrıntılı konu başlığı (alt kategori); üst değer bir Kontrol Alanıdır.' },
    { code: 'TUR', name: 'Kontrol Türü', category: 'Kontrol', valueType: 'none', description: 'Teknik, operasyonel, yönetsel, mevzuat odaklı, süreç odaklı.' },
    { code: 'NITELIK', name: 'Kontrol Niteliği', category: 'Kontrol', valueType: 'none', system: true, description: 'Önleyici / Tespit edici / Düzeltici (kontrol kaydındaki “nitelik” alanı).' },
    { code: 'YONTEM', name: 'Kontrol Yöntemi', category: 'Kontrol', valueType: 'none', description: 'Doküman, örneklem, yetki, yapılandırma inceleme vb.' },
    { code: 'ONCELIK', name: 'Kontrol Önceliği', category: 'Kontrol', valueType: 'none', description: 'Planlama önceliği.' },
    { code: 'POTANSIYEL', name: 'Otomasyon Potansiyeli', category: 'Otomasyon', valueType: 'none', description: 'Tahmini değerlendirme; gerçekleşmiş otomasyon değildir.' },
    { code: 'OTOTUR', name: 'Otomasyon Türü', category: 'Otomasyon', valueType: 'rate', description: 'Değer: (hazırlık + uygulama) süresi üzerinden kazanım oranı (0–1).' },
    { code: 'ZORLUK', name: 'Uygulama Zorluğu', category: 'Otomasyon', valueType: 'difficulty', description: 'Değer: varsayılan geliştirme süresi (saat) ve uygulanabilirlik puanı (1–5).' },
    { code: 'VERIERISIM', name: 'Veri Erişilebilirliği', category: 'Otomasyon', valueType: 'number', description: 'Değer: otomasyon puanlamasında veri erişilebilirliği puanı (1–5).' },
    { code: 'UZMANLIK', name: 'Uzmanlık Alanı', category: 'Organizasyon', valueType: 'none', description: 'Ekip üyesi uzmanlık alanları (kapasite planı).' },
    { code: 'SYS', name: 'Sistem ve Analiz Parametreleri', category: 'Planlama / Analiz', valueType: 'sys', system: true,
        description: 'Çalışma takvimi, kapasite oranları, eşikler ve içe aktarma sınırları.' },
];

// Eski şablonlar ve revizyonlar, öncelik kodunu okumaya devam eder.
const ARCHIVED_PARAM_GROUPS = new Set(['ONCELIK', 'POTANSIYEL', 'OTOTUR', 'ZORLUK', 'VERIERISIM']);
const ARCHIVED_SYSTEM_PARAM_CODES = new Set([
    'BAKIM', 'OTO_GERCEK', 'ONC1', 'ONC2', 'KAZ_YUKSEK', 'KAZ_ORTA',
    'W_ISYUKU', 'W_SIKLIK', 'W_VERI', 'W_UYGULANABILIRLIK', 'W_KAZANIM', 'W_MALIYET',
    'B_ISYUKU', 'B_SIKLIK', 'B_KAZANIM', 'B_MALIYET', 'OPT_W_ORTAK',
]);

export const CURRENT_PARAM_GROUPS = PARAM_GROUPS.filter(group => !ARCHIVED_PARAM_GROUPS.has(group.code));
export const isCurrentPlanningParam = (param: { group: string; code: string }) =>
    !ARCHIVED_PARAM_GROUPS.has(param.group) && (param.group !== 'SYS' || !ARCHIVED_SYSTEM_PARAM_CODES.has(param.code));

export const PARAM_GROUP_CODES = PARAM_GROUPS.map((g) => g.code);

/** Kontrol kaydı alanı → parametre grubu (kod doğrulaması). */
export const CONTROL_CODE_FIELDS: Record<string, string> = {
    areaCode: 'ALAN', subAreaCode: 'ALTALAN', kindCode: 'TUR', methodCode: 'YONTEM', priorityCode: 'ONCELIK',
    automationPotential: 'POTANSIYEL', automationType: 'OTOTUR',
};

export interface FieldMeta {
    key: string; // API alan adı
    template: string; // Excel sütun başlığı
    label: string;
    section: 'İşlem' | 'Temel' | 'Organizasyon' | 'Sınıflandırma' | 'Planlama' | 'Otomasyon' | 'Risk ve Mevzuat' | 'Diğer';
    required: 'Evet' | 'Hayır' | 'Koşullu';
    type: string;
    values: string; // kabul edilen değerler
    max?: number;
    example: string;
    whenEmpty: string;
    updatable: string;
    screens: string;
    description: string;
}

/** Kontrol envanteri + yıllık plan alanları — veri sözlüğü ve Excel şablonu. */
export const FIELDS: FieldMeta[] = [
    { key: 'op', template: 'İşlem Türü', label: 'İşlem Türü', section: 'İşlem', required: 'Evet', type: 'Liste', values: 'EKLE, GÜNCELLE, PASİF ET, AKTİF ET', max: 10, example: 'EKLE', whenEmpty: 'Satır işlenmez (kritik hata)', updatable: '—', screens: 'Import ve Export Merkezi', description: 'Satırda yapılacak işlem.' },
    { key: 'controlCode', template: 'Kontrol Kodu', label: 'Kontrol Kodu', section: 'Temel', required: 'Koşullu', type: 'Metin', values: 'BTK-XXXX', max: 40, example: 'BTK-0042', whenEmpty: 'EKLE: boşsa sistem üretir. GÜNCELLE: zorunlu', updatable: 'Hayır', screens: 'Kontrol Envanteri, tüm planlama ekranları', description: 'Kontrolün kalıcı kimliği. Yıllar arası karşılaştırma kalıcı sistem kimliğini kullanır.' },
    { key: 'name', template: 'Kontrol Adı', label: 'Kontrol Adı', section: 'Temel', required: 'Koşullu', type: 'Metin', values: 'Serbest metin', max: 500, example: 'SIEM log kaynağı kesinti alarmı', whenEmpty: 'EKLE: kontrol kodu kullanılır; GÜNCELLE: korunur', updatable: 'Evet (yeni sürüm)', screens: 'Kontrol Envanteri', description: 'Kısa ad.' },
    { key: 'name', template: 'Kontrol Adı', label: 'Kontrol Adı', section: 'Temel', required: 'Hayır', type: 'Metin', values: 'Serbest metin', max: 500, example: 'Erişim gözden geçirme', whenEmpty: 'Yeni kontrolde tanımdan üretilir; güncellemede korunur', updatable: 'Evet', screens: 'Kontrol Envanteri', description: 'Kontrolün açıklayıcı adı.' },
    { key: 'description', template: 'Kontrol Tanımı', label: 'Kontrol Tanımı', section: 'Temel', required: 'Evet', type: 'Metin', values: 'Serbest metin', max: 10000, example: 'Yedekleme işleri günlük olarak izlenmektedir.', whenEmpty: 'EKLE: kritik hata; GÜNCELLE: korunur', updatable: 'Evet (yeni sürüm)', screens: 'Kontrol Envanteri, Dönem Kontrolleri', description: 'Kontrol ifadesi. Değişiklik kontrolün yeni sürümünü oluşturur; uygulanmış yılların tanımı sessizce değişmez.' },
    { key: 'gmy', template: 'GMY', label: 'İlgili GMY', section: 'Organizasyon', required: 'Hayır', type: 'Liste', values: 'Organizasyon Yönetimi › GMY adı/kodu', max: 120, example: 'GMY 4', whenEmpty: 'Direktörlüğün GMY\'si kullanılır', updatable: 'Evet', screens: 'Organizasyonel Kapsam', description: 'Bilgi amaçlı; direktörlüğün bağlı olduğu GMY ile uyumlu olmalıdır.' },
    { key: 'directorate', template: 'Direktörlük', label: 'İlgili Direktörlük', section: 'Organizasyon', required: 'Evet', type: 'Liste', values: 'Organizasyon Yönetimi › Direktörlük adı/kodu', max: 120, example: 'Bilgi Güvenliği Direktörlüğü', whenEmpty: 'EKLE: kritik hata', updatable: 'Evet', screens: 'Organizasyonel Kapsam, filtreler', description: 'Kontrolün uygulandığı direktörlük.' },
    { key: 'orgUnit', template: 'Birim', label: 'İlgili Birim', section: 'Organizasyon', required: 'Hayır', type: 'Liste', values: 'Seçilen direktörlüğün birimleri', max: 120, example: 'SOC Birimi', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Organizasyonel Kapsam', description: 'Direktörlük altı birim; seçilen direktörlüğe ait olmalıdır.' },
    { key: 'areaCode', template: 'Kontrol Alanı', label: 'Kontrol Alanı (Kategori)', section: 'Sınıflandırma', required: 'Evet', type: 'Liste', values: 'Parametre › Kontrol Alanı', max: 80, example: 'Yedekleme ve Kurtarma', whenEmpty: 'EKLE: kritik hata', updatable: 'Evet', screens: 'Portföy, Takvim filtreleri', description: 'Ana konu başlığı.' },
    { key: 'subAreaCode', template: 'Kontrol Alt Alanı', label: 'Kontrol Alt Alanı', section: 'Sınıflandırma', required: 'Hayır', type: 'Liste', values: 'Parametre › Kontrol Alt Alanı (seçilen alana bağlı)', max: 120, example: '', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Portföy', description: 'Seçilen alana ait değilse uyarı.' },
    { key: 'kindCode', template: 'Kontrol Türü', label: 'Kontrol Türü', section: 'Sınıflandırma', required: 'Evet', type: 'Liste', values: 'Parametre › Kontrol Türü', max: 40, example: 'Operasyonel', whenEmpty: 'EKLE: kritik hata', updatable: 'Evet', screens: 'Portföy', description: 'Teknik, operasyonel, yönetsel…' },
    { key: 'nature', template: 'Kontrol Niteliği', label: 'Kontrol Niteliği', section: 'Sınıflandırma', required: 'Hayır', type: 'Liste', values: 'Önleyici, Tespit edici, Düzeltici', max: 40, example: 'Tespit edici', whenEmpty: 'EKLE: Önleyici; GÜNCELLE: korunur', updatable: 'Evet', screens: 'Portföy', description: 'Kontrolün işlevi.' },
    { key: 'methodCode', template: 'Kontrol Yöntemi', label: 'Kontrol Yöntemi', section: 'Sınıflandırma', required: 'Hayır', type: 'Liste', values: 'Parametre › Kontrol Yöntemi', max: 60, example: 'Sistem çıktısı inceleme', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Portföy', description: 'Doküman, örneklem, yetki, yapılandırma inceleme vb.' },
    { key: 'frequency', template: 'Kontrol Sıklığı', label: 'Kontrol Periyodu', section: 'Planlama', required: 'Evet', type: 'Liste', values: 'Günlük, Haftalık, Aylık, 2 Aylık, 3 Aylık, 4 Aylık, 6 Aylık, Yıllık, Arızi', max: 20, example: 'Aylık', whenEmpty: 'EKLE: kritik hata', updatable: 'Evet', screens: 'Plan, Takvim, Periyodik Dağılım, İş Yükü', description: 'Yıllık uygulama sayısı bu alan, çalışma takvimi ve geçerlilik tarihleriyle otomatik hesaplanır. Envanterdeki değer varsayılandır; yıla özel değer Yıllık Planda tutulur.' },
    { key: 'priorityCode', template: 'Kontrol Önceliği', label: 'Kontrol Önceliği', section: 'Sınıflandırma', required: 'Hayır', type: 'Liste', values: 'Parametre › Kontrol Önceliği', max: 20, example: 'Orta', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Plan, Portföy', description: 'Planlama önceliği.' },
    { key: 'technicalDepth', template: 'Teknik Derinlik', label: 'Teknik Derinlik', section: 'Planlama', required: 'Koşullu', type: 'Tam sayı', values: 'Parametre › Teknik Derinlik (1–5)', max: 2, example: '2', whenEmpty: 'Dört süre de girilmediyse “süre eksik” uyarısı', updatable: 'Evet', screens: 'Plan, İş Yükü', description: 'Varsayılan süreler bu seviyeden hesaplanır (seviye süresi × sıklık çarpanı).' },
    { key: 'prepHours', template: 'Hazırlık Süresi (Saat)', label: 'Hazırlık Süresi (saat)', section: 'Planlama', required: 'Hayır', type: 'Sayı', values: '0–500', max: 6, example: '1,5', whenEmpty: 'Teknik derinlik varsayılanı', updatable: 'Evet', screens: 'Plan, İş Yükü', description: 'Bir uygulama için hazırlık süresi (birinci kontrolcü).' },
    { key: 'execHours', template: 'Uygulama Süresi (Saat)', label: 'Uygulama Süresi (saat)', section: 'Planlama', required: 'Hayır', type: 'Sayı', values: '0–500', max: 6, example: '3', whenEmpty: 'Teknik derinlik varsayılanı', updatable: 'Evet', screens: 'Plan, İş Yükü', description: 'Bir uygulama için uygulama süresi (birinci kontrolcü).' },
    { key: 'evalHours', template: 'Değerlendirme Süresi (Saat)', label: 'Değerlendirme Süresi (saat)', section: 'Planlama', required: 'Hayır', type: 'Sayı', values: '0–500', max: 6, example: '1,5', whenEmpty: 'Teknik derinlik varsayılanı', updatable: 'Evet', screens: 'Plan, İş Yükü', description: 'Bir uygulama için değerlendirme süresi (birinci kontrolcü).' },
    { key: 'secondReviewHours', template: 'İkinci Kontrolcü Süresi (Saat)', label: 'İkinci Kontrolcü Süresi (saat)', section: 'Planlama', required: 'Hayır', type: 'Sayı', values: '0–500', max: 6, example: '0,7', whenEmpty: 'Varsayılan; sıklıkta ikinci kontrolcü yoksa 0', updatable: 'Evet', screens: 'Plan, İş Yükü, Ekip ve Kapasite', description: 'İkinci kontrolcü inceleme süresi; ikinci kontrolcünün iş yüküne yazılır.' },
    { key: 'secondReviewRequired', template: 'İkinci Kontrolcü Gerekli', label: 'İkinci Kontrolcü Gerekli mi', section: 'Planlama', required: 'Hayır', type: 'Evet/Hayır', values: 'Evet, Hayır, boş', max: 5, example: 'Evet', whenEmpty: 'Sıklık varsayılanı', updatable: 'Evet', screens: 'Plan', description: 'Boşsa sıklık parametresindeki “ikinci kontrolcü” değeri kullanılır.' },
    { key: 'assignee', template: 'Birinci Kontrolcü', label: 'Birinci Kontrolcü', section: 'Planlama', required: 'Hayır', type: 'Kullanıcı', values: 'Kullanıcı e-postası (ekip üyesi)', max: 120, example: 'ayse.k@kurum.com.tr', whenEmpty: 'Atanmamış (uyarı)', updatable: 'Evet (yıllık plan)', screens: 'Yıllık Plan, Ekip ve Kapasite', description: 'Yıla özel; yalnız Yıllık Plan importunda kullanılır. Kullanıcı yeniden tanımlanmaz.' },
    { key: 'secondController', template: 'İkinci Kontrolcü', label: 'İkinci Kontrolcü', section: 'Planlama', required: 'Hayır', type: 'Kullanıcı', values: 'Kullanıcı e-postası (ekip üyesi)', max: 120, example: 'mehmet.y@kurum.com.tr', whenEmpty: 'Atanmamış (uyarı)', updatable: 'Evet (yıllık plan)', screens: 'Yıllık Plan, Ekip ve Kapasite', description: 'Görevler ayrılığı gereği birinci kontrolcüden farklı olmalıdır.' },
    { key: 'months', template: 'Planlanan Aylar', label: 'Planlanan Aylar', section: 'Planlama', required: 'Koşullu', type: 'Ay listesi', values: '1–12 veya ay adları, virgülle', max: 60, example: '3,6,9,12', whenEmpty: 'Sistem dengeli dönem önerir (uyarı)', updatable: 'Evet (yıllık plan)', screens: 'Takvim, Periyodik Dağılım', description: 'Yalnız 2/3/4/6 aylık, yıllık ve arızi kontroller. Her periyot penceresinde aynı sıradaki ay (eşit aralık) olmalıdır.' },
    { key: 'validFrom', template: 'Geçerlilik Başlangıcı', label: 'Geçerlilik Başlangıcı', section: 'Temel', required: 'Hayır', type: 'Tarih', values: 'GG.AA.YYYY', max: 10, example: '01.07.2027', whenEmpty: 'Sınırsız', updatable: 'Evet', screens: 'Plan, Takvim', description: 'Bu tarihten önceki dönemler planlanmaz (yıl ortası eklenen kontrol).' },
    { key: 'validTo', template: 'Geçerlilik Bitişi', label: 'Geçerlilik Bitişi', section: 'Temel', required: 'Hayır', type: 'Tarih', values: 'GG.AA.YYYY', max: 10, example: '31.12.2028', whenEmpty: 'Sınırsız', updatable: 'Evet', screens: 'Plan, Takvim', description: 'Bu tarihten sonraki dönemler planlanmaz.' },
    { key: 'mehaz', template: 'Mehaz', label: 'Mehaz', section: 'Risk ve Mevzuat', required: 'Hayır', type: 'Metin', values: 'Serbest metin', max: 8000, example: 'SPK Bilgi Sistemleri Tebliği Madde 22.4', whenEmpty: 'Boş / korunur (mehazsız kontroller raporlanır)', updatable: 'Evet (yeni sürüm)', screens: 'Risk ve Mevzuat Matrisi', description: 'Mevzuat/iç düzenleme referans metni. Yapılandırılmış madde ilişkileri “Mevzuat ve Risk Eşleştirme” sayfasından girilir.' },
    { key: 'status', template: 'Envanter Durumu', label: 'Envanter Durumu', section: 'Temel', required: 'Hayır', type: 'Liste', values: 'Aktif, Pasif', max: 10, example: 'Aktif', whenEmpty: 'EKLE: Aktif; GÜNCELLE: korunur', updatable: 'PASİF ET / AKTİF ET ile', screens: 'Kontrol Envanteri', description: 'Pasif kontroller yeni yıl planına alınmaz; geçmişi korunur.' },
    { key: 'testSteps', template: 'Test Adımları', label: 'Test Adımları', section: 'Diğer', required: 'Hayır', type: 'Metin', values: 'Serbest metin', max: 10000, example: 'Kanıtı inceleyin.', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Kontrol Düzenleme', description: 'Kontrol testinde izlenecek adımlar.' },
    { key: 'contactPerson', template: 'İletişim Kişisi', label: 'İletişim Kişisi', section: 'Organizasyon', required: 'Hayır', type: 'E-posta', values: 'Aktif kullanıcı e-postası', max: 254, example: 'iletisim@kurum.example', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Kontrol Düzenleme', description: 'Kontrolün iletişim kişisini kullanıcı e-postasıyla eşler.' },
    { key: 'notes', template: 'Kontrolör Notu', label: 'Kontrolör Notu', section: 'Diğer', required: 'Hayır', type: 'Metin', values: 'Serbest metin', max: 10000, example: 'Örneklem kapsamını doğrulayın.', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Kontrol Düzenleme', description: 'Kontrolörün ek notu.' },
    { key: 'planningNote', template: 'Planlama Notu', label: 'Planlama Notu', section: 'Diğer', required: 'Hayır', type: 'Metin', values: 'Serbest metin', max: 1000, example: 'Yeni süreç – 2027 Q2 devreye alınacak', whenEmpty: 'Boş / korunur', updatable: 'Evet', screens: 'Plan', description: 'Planlama açıklaması.' },
];

export const CURRENT_FIELDS = FIELDS.filter(field => !['priorityCode', 'name', 'status'].includes(field.key));

export const LINK_COLUMNS = ['Kontrol Kodu', 'İlişki Türü', 'Mevzuat Kodu veya Risk Kodu', 'Madde No', 'İlişki Açıklaması', 'Risk Eşleştirme Türü'];
export const TEMPLATE_VERSION = '1.0-GRC';
export const INVENTORY_IMPORT_OPS = ['EKLE', 'GÜNCELLE'] as const;
export const IMPORT_OPS = [...INVENTORY_IMPORT_OPS, 'PASİF ET', 'AKTİF ET'] as const;
export type ImportOp = (typeof IMPORT_OPS)[number];

export const FREQUENCY_LABELS: Record<string, string> = {
    DAILY: 'Günlük', WEEKLY: 'Haftalık', MONTHLY: 'Aylık', BIMONTHLY: '2 Aylık', QUARTERLY: '3 Aylık', FOUR_MONTHLY: '4 Aylık',
    SEMI_ANNUAL: '6 Aylık', ANNUAL: 'Yıllık', AD_HOC: 'Arızi',
};
export const NATURE_LABELS: Record<string, string> = { PREVENTIVE: 'Önleyici', DETECTIVE: 'Tespit edici', CORRECTIVE: 'Düzeltici' };
export const AUTOMATION_LABELS: Record<string, string> = { MANUAL: 'Manuel', SEMI_AUTOMATED: 'Yarı otomatik', AUTOMATED: 'Otomatik' };

/** Plan durumu → Türkçe etiket (iş akışı mevcut AnnualPlanDraft durumlarıdır). */
export const PLAN_STATUS_LABELS: Record<string, string> = {
    OPEN: 'Taslak', IN_REVIEW: 'İncelemede', PENDING_APPROVAL: 'Onay Bekliyor', CHANGES_REQUESTED: 'Revize Ediliyor',
    APPROVED: 'Onaylandı', APPLIED: 'Onaylandı ve Uygulandı', ARCHIVED: 'Arşivlendi' /* PlanningYear.status */,
};

/** Parametre/tatil değişikliğinin kilitli olduğu plan durumları (onay sürecinde/onaylı plan). */
export const PARAM_LOCKED_PLAN_STATUSES = ['IN_REVIEW', 'PENDING_APPROVAL', 'APPROVED', 'APPLIED', 'ARCHIVED'];
