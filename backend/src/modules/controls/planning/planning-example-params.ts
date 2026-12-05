/**
 * Kontrol Alanı / Alt Alanı / Yöntemi için ÖRNEK sınıflandırma seti (kullanıcı kararı 2026-12-05).
 * Kuruma özgü gruplar boş kaldığında Excel şablonunun zorunlu "Kontrol Alanı" açılır listesi boş geliyor ve
 * şablonla kontrol eklenemiyordu. Bu set yeni planlama yıllarının varsayılanına eklenir; mevcut yıllara
 * migration 20261220100000_planning_example_classifications ile — yalnız ilgili grubu BOŞ olan yıllara — yazılır.
 * Değerler Parametre Yönetimi'nden değiştirilebilir/pasifleştirilebilir. Migration SQL'i bu listeyle aynı tutulmalıdır.
 */
import type { DefaultParam } from './planning-defaults';

const AREAS: { code: string; name: string; subs: string[] }[] = [
    { code: 'ALN01', name: 'Erişim Yönetimi', subs: ['Kullanıcı hesap yönetimi', 'Ayrıcalıklı erişim', 'Erişim gözden geçirme', 'Kimlik doğrulama / MFA'] },
    { code: 'ALN02', name: 'Değişiklik Yönetimi', subs: ['Uygulama değişiklikleri', 'Altyapı / konfigürasyon değişiklikleri', 'Acil değişiklikler'] },
    { code: 'ALN03', name: 'Yedekleme ve Kurtarma', subs: ['Yedekleme işleri', 'Geri dönüş testleri', 'Yedek saklama'] },
    { code: 'ALN04', name: 'İş Sürekliliği ve Felaket Kurtarma', subs: ['İSP / FKM testleri', 'Felaket kurtarma merkezi'] },
    { code: 'ALN05', name: 'Güvenlik İzleme ve Olay Yönetimi', subs: ['Log yönetimi / SIEM', 'Olay müdahalesi', 'Zafiyet yönetimi', 'Zararlı yazılım / EDR'] },
    { code: 'ALN06', name: 'Ağ ve Altyapı Güvenliği', subs: ['Güvenlik duvarı kuralları', 'Uzaktan erişim / VPN', 'Sistem sıkılaştırma', 'Yama yönetimi'] },
    { code: 'ALN07', name: 'BT Operasyonları', subs: ['İş zamanlama (batch)', 'Kapasite ve performans', 'Olay / problem yönetimi'] },
    { code: 'ALN08', name: 'Veri Güvenliği ve KVKK', subs: ['Veri sınıflandırma', 'Veri maskeleme', 'Veri imha'] },
    { code: 'ALN09', name: 'Dış Hizmet ve Tedarikçi Yönetimi', subs: ['Dış hizmet risk değerlendirmesi', 'Sözleşme ve SLA izleme'] },
    { code: 'ALN10', name: 'BT Yönetişimi ve Uyum', subs: ['Politika ve prosedürler', 'Mevzuat uyumu', 'Eğitim ve farkındalık'] },
];

const METHODS = ['Doküman inceleme', 'Örneklem testi', 'Sistem / konfigürasyon inceleme', 'Yetki listesi inceleme',
    'Log / sistem çıktısı inceleme', 'Gözlem', 'Görüşme', 'Yeniden uygulama'];

const row = (group: string, code: string, name: string, sortOrder: number, parentCode: string | null = null): DefaultParam => ({
    group, code, name, description: null, parentCode, value: null, isActive: true, sortOrder, isSystem: false,
});

export const EXAMPLE_CLASSIFICATION_PARAMS: DefaultParam[] = [
    ...AREAS.map((area, i) => row('ALAN', area.code, area.name, i + 1)),
    ...AREAS.flatMap((area) => area.subs.map((sub, j) => row('ALTALAN', `${area.code.replace('ALN', 'ALT')}${String(j + 1).padStart(2, '0')}`, sub, j + 1, area.code))),
    ...METHODS.map((name, i) => row('YONTEM', `YNT${String(i + 1).padStart(2, '0')}`, name, i + 1)),
];
