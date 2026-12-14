/**
 * Planlama parametrelerinin VARSAYILAN seti — yalnız hiçbir yılın seti yokken ilk yıl açılışında kullanılır.
 * Kaynak: BT İç Kontrol Planlama Platformu v1.1 başlangıç parametreleri (genel gruplar). ALAN, ALTALAN ve YONTEM
 * için örnek set planning-example-params.ts'ten eklenir (değiştirilebilir); UZMANLIK Parametre Yönetimi'nden girilir.
 * Değer tipleri: SIKLIK {tip, aralik, carpan, ikinci, donemSonu}; DERINLIK {hz, uyg, deg, ik} (saat);
 * OTOTUR oran (0-1); ZORLUK {gelistirme (saat), puan}; VERIERISIM puan; SYS sayı/dizi/metin/bool.
 */
import { PlanningParam } from './planning-calc';
import { EXAMPLE_CLASSIFICATION_PARAMS } from './planning-example-params';

export interface DefaultParam extends PlanningParam { description?: string | null; isSystem?: boolean }

const BASE_PLANNING_PARAMS: DefaultParam[] = [
 {
  "group": "SIKLIK",
  "code": "DAILY",
  "name": "Günlük",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Günlük",
   "aralik": 1,
   "carpan": 0.04,
   "ikinci": false,
   "donemSonu": 1
  },
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "SIKLIK",
  "code": "WEEKLY",
  "name": "Haftalık",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Haftalık",
   "aralik": 1,
   "carpan": 0.12,
   "ikinci": true,
   "donemSonu": 1
  },
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "SIKLIK",
  "code": "MONTHLY",
  "name": "Aylık",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Periyodik",
   "aralik": 1,
   "carpan": 0.35,
   "ikinci": true,
   "donemSonu": 1
  },
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "SIKLIK",
  "code": "BIMONTHLY",
  "name": "2 Aylık",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Periyodik",
   "aralik": 2,
   "carpan": 0.45,
   "ikinci": true,
   "donemSonu": 2
  },
  "isActive": true,
  "sortOrder": 4,
  "isSystem": false
 },
 {
  "group": "SIKLIK",
  "code": "QUARTERLY",
  "name": "3 Aylık",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Periyodik",
   "aralik": 3,
   "carpan": 0.55,
   "ikinci": true,
   "donemSonu": 3
  },
  "isActive": true,
  "sortOrder": 5,
  "isSystem": false
 },
 {
  "group": "SIKLIK",
  "code": "FOUR_MONTHLY",
  "name": "4 Aylık",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Periyodik",
   "aralik": 4,
   "carpan": 0.65,
   "ikinci": true,
   "donemSonu": 4
  },
  "isActive": true,
  "sortOrder": 6,
  "isSystem": false
 },
 {
  "group": "SIKLIK",
  "code": "SEMI_ANNUAL",
  "name": "6 Aylık",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Periyodik",
   "aralik": 6,
   "carpan": 0.8,
   "ikinci": true,
   "donemSonu": 6
  },
  "isActive": true,
  "sortOrder": 7,
  "isSystem": false
 },
 {
  "group": "SIKLIK",
  "code": "ANNUAL",
  "name": "Yıllık",
  "description": null,
  "parentCode": null,
  "value": {
   "tip": "Periyodik",
   "aralik": 12,
   "carpan": 1,
   "ikinci": true,
   "donemSonu": 12
  },
  "isActive": true,
  "sortOrder": 8,
  "isSystem": false
 },
 {
  "group": "TUR",
  "code": "TUR01",
  "name": "Teknik",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "TUR",
  "code": "TUR02",
  "name": "Operasyonel",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "TUR",
  "code": "TUR03",
  "name": "Yönetsel",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "TUR",
  "code": "TUR04",
  "name": "Mevzuat odaklı",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 4,
  "isSystem": false
 },
 {
  "group": "TUR",
  "code": "TUR05",
  "name": "Süreç odaklı",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 5,
  "isSystem": false
 },
 {
  "group": "NITELIK",
  "code": "PREVENTIVE",
  "name": "Önleyici",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "NITELIK",
  "code": "DETECTIVE",
  "name": "Tespit edici",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "NITELIK",
  "code": "CORRECTIVE",
  "name": "Düzeltici",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "ONCELIK",
  "code": "YUKSEK",
  "name": "Yüksek",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "ONCELIK",
  "code": "ORTA",
  "name": "Orta",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "ONCELIK",
  "code": "DUSUK",
  "name": "Düşük",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "POTANSIYEL",
  "code": "YUKSEK",
  "name": "Yüksek",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "POTANSIYEL",
  "code": "ORTA",
  "name": "Orta",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "POTANSIYEL",
  "code": "DUSUK",
  "name": "Düşük",
  "description": null,
  "parentCode": null,
  "value": null,
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "DERINLIK",
  "code": "1",
  "name": "Seviye 1",
  "description": "Temel kontrol ve doküman inceleme",
  "parentCode": null,
  "value": {
   "hz": 2,
   "uyg": 4,
   "deg": 2,
   "ik": 1
  },
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "DERINLIK",
  "code": "2",
  "name": "Seviye 2",
  "description": "Sistem çıktısı ve yapılandırma inceleme",
  "parentCode": null,
  "value": {
   "hz": 4,
   "uyg": 8,
   "deg": 4,
   "ik": 2
  },
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "DERINLIK",
  "code": "3",
  "name": "Seviye 3",
  "description": "Ayrıntılı teknik analiz",
  "parentCode": null,
  "value": {
   "hz": 6,
   "uyg": 12,
   "deg": 6,
   "ik": 3
  },
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "DERINLIK",
  "code": "4",
  "name": "Seviye 4",
  "description": "Uygulamalı teknik doğrulama",
  "parentCode": null,
  "value": {
   "hz": 8,
   "uyg": 18,
   "deg": 8,
   "ik": 4
  },
  "isActive": true,
  "sortOrder": 4,
  "isSystem": false
 },
 {
  "group": "DERINLIK",
  "code": "5",
  "name": "Seviye 5",
  "description": "Birden fazla sistem veya mekanizmayı kapsayan bütünleşik teknik değerlendirme",
  "parentCode": null,
  "value": {
   "hz": 10,
   "uyg": 24,
   "deg": 10,
   "ik": 5
  },
  "isActive": true,
  "sortOrder": 5,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO01",
  "name": "Otomatik veri toplama",
  "description": null,
  "parentCode": null,
  "value": 0.4,
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO02",
  "name": "Otomatik rapor oluşturma",
  "description": null,
  "parentCode": null,
  "value": 0.4,
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO03",
  "name": "Otomatik veri karşılaştırma",
  "description": null,
  "parentCode": null,
  "value": 0.5,
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO04",
  "name": "Otomatik örneklem seçimi",
  "description": null,
  "parentCode": null,
  "value": 0.25,
  "isActive": true,
  "sortOrder": 4,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO05",
  "name": "Otomatik yapılandırma analizi",
  "description": null,
  "parentCode": null,
  "value": 0.5,
  "isActive": true,
  "sortOrder": 5,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO06",
  "name": "Otomatik yetki analizi",
  "description": null,
  "parentCode": null,
  "value": 0.55,
  "isActive": true,
  "sortOrder": 6,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO07",
  "name": "Otomatik log analizi",
  "description": null,
  "parentCode": null,
  "value": 0.5,
  "isActive": true,
  "sortOrder": 7,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO08",
  "name": "Otomatik mevzuat eşleştirme",
  "description": null,
  "parentCode": null,
  "value": 0.3,
  "isActive": true,
  "sortOrder": 8,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO09",
  "name": "Yarı otomatik kontrol",
  "description": null,
  "parentCode": null,
  "value": 0.3,
  "isActive": true,
  "sortOrder": 9,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO10",
  "name": "Tam otomasyona uygun kontrol",
  "description": null,
  "parentCode": null,
  "value": 0.7,
  "isActive": true,
  "sortOrder": 10,
  "isSystem": false
 },
 {
  "group": "OTOTUR",
  "code": "OTO11",
  "name": "Manuel değerlendirme gerektiren kontrol",
  "description": null,
  "parentCode": null,
  "value": 0,
  "isActive": true,
  "sortOrder": 11,
  "isSystem": false
 },
 {
  "group": "ZORLUK",
  "code": "DUSUK",
  "name": "Düşük",
  "description": null,
  "parentCode": null,
  "value": {
   "gelistirme": 16,
   "puan": 5
  },
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "ZORLUK",
  "code": "ORTA",
  "name": "Orta",
  "description": null,
  "parentCode": null,
  "value": {
   "gelistirme": 40,
   "puan": 3
  },
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "ZORLUK",
  "code": "YUKSEK",
  "name": "Yüksek",
  "description": null,
  "parentCode": null,
  "value": {
   "gelistirme": 80,
   "puan": 1
  },
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "VERIERISIM",
  "code": "YUKSEK",
  "name": "Yüksek",
  "description": null,
  "parentCode": null,
  "value": 5,
  "isActive": true,
  "sortOrder": 1,
  "isSystem": false
 },
 {
  "group": "VERIERISIM",
  "code": "ORTA",
  "name": "Orta",
  "description": null,
  "parentCode": null,
  "value": 3,
  "isActive": true,
  "sortOrder": 2,
  "isSystem": false
 },
 {
  "group": "VERIERISIM",
  "code": "DUSUK",
  "name": "Düşük",
  "description": null,
  "parentCode": null,
  "value": 1,
  "isActive": true,
  "sortOrder": 3,
  "isSystem": false
 },
 {
  "group": "SYS",
  "code": "GUNLUK_SAAT",
  "name": "Günlük çalışma saati",
  "description": "saat",
  "parentCode": null,
  "value": 8,
  "isActive": true,
  "sortOrder": 1,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "GUNLUK_ESAS",
  "name": "Günlük kontrol hesaplama esası",
  "description": "IS_GUNU / TAKVIM_GUNU",
  "parentCode": null,
  "value": "IS_GUNU",
  "isActive": true,
  "sortOrder": 2,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "HAFTA_GUN",
  "name": "Haftalık kontrol günü (1=Pazartesi…7=Pazar)",
  "description": "Haftalık kontrol günü (1=Pazartesi…7=Pazar). GRC görev motoru haftalık görevleri bu güne planlar; varsayılan Cuma.",
  "parentCode": null,
  "value": 5,
  "isActive": true,
  "sortOrder": 3,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "HAFTA_TATIL_ATLA",
  "name": "Haftalık kontrol tatile denk gelirse atlansın",
  "description": "evet/hayır",
  "parentCode": null,
  "value": true,
  "isActive": true,
  "sortOrder": 4,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "HAFTA_SONU",
  "name": "Hafta sonu günleri (1=Pzt…7=Paz)",
  "description": "liste",
  "parentCode": null,
  "value": [
   6,
   7
  ],
  "isActive": true,
  "sortOrder": 5,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "IZIN",
  "name": "Yıllık izin (gün)",
  "description": "gün",
  "parentCode": null,
  "value": 20,
  "isActive": true,
  "sortOrder": 6,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "EGITIM",
  "name": "Eğitim (gün)",
  "description": "gün",
  "parentCode": null,
  "value": 5,
  "isActive": true,
  "sortOrder": 7,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "TOPLANTI",
  "name": "Toplantı payı",
  "description": "oran",
  "parentCode": null,
  "value": 0.1,
  "isActive": true,
  "sortOrder": 8,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "IDARI",
  "name": "İdari faaliyet payı",
  "description": "oran",
  "parentCode": null,
  "value": 0.1,
  "isActive": true,
  "sortOrder": 9,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "DIGER",
  "name": "Diğer planlı faaliyet payı",
  "description": "oran",
  "parentCode": null,
  "value": 0.15,
  "isActive": true,
  "sortOrder": 10,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "REZERV",
  "name": "Beklenmeyen çalışma rezervi",
  "description": "oran",
  "parentCode": null,
  "value": 0.1,
  "isActive": true,
  "sortOrder": 11,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "E1",
  "name": "Kapasite eşiği – Düşük üst sınırı",
  "description": "oran",
  "parentCode": null,
  "value": 0.6,
  "isActive": true,
  "sortOrder": 12,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "E2",
  "name": "Kapasite eşiği – Dengeli üst sınırı",
  "description": "oran",
  "parentCode": null,
  "value": 0.8,
  "isActive": true,
  "sortOrder": 13,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "E3",
  "name": "Kapasite eşiği – Yüksek üst sınırı",
  "description": "oran",
  "parentCode": null,
  "value": 0.9,
  "isActive": true,
  "sortOrder": 14,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "E4",
  "name": "Kapasite eşiği – Kritik üst sınırı",
  "description": "oran",
  "parentCode": null,
  "value": 1,
  "isActive": true,
  "sortOrder": 15,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "BAKIM",
  "name": "Otomasyon yıllık bakım oranı",
  "description": "oran",
  "parentCode": null,
  "value": 0.2,
  "isActive": true,
  "sortOrder": 16,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "OTO_GERCEK",
  "name": "Otomasyon kazanımı gerçekleşme oranı (senaryo varsayılanı)",
  "description": "oran",
  "parentCode": null,
  "value": 0.7,
  "isActive": true,
  "sortOrder": 17,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "ONC1",
  "name": "Otomasyon önceliği eşiği 1 (puan ≥)",
  "description": "puan",
  "parentCode": null,
  "value": 3.5,
  "isActive": true,
  "sortOrder": 18,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "ONC2",
  "name": "Otomasyon önceliği eşiği 2 (puan ≥)",
  "description": "puan",
  "parentCode": null,
  "value": 2.75,
  "isActive": true,
  "sortOrder": 19,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "KAZ_YUKSEK",
  "name": "Yüksek kazanım eşiği (saat/yıl)",
  "description": "saat",
  "parentCode": null,
  "value": 50,
  "isActive": true,
  "sortOrder": 20,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "KAZ_ORTA",
  "name": "Orta kazanım eşiği (saat/yıl)",
  "description": "saat",
  "parentCode": null,
  "value": 15,
  "isActive": true,
  "sortOrder": 21,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "W_ISYUKU",
  "name": "Ağırlık – Yıllık iş yükü",
  "description": "oran",
  "parentCode": null,
  "value": 0.25,
  "isActive": true,
  "sortOrder": 22,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "W_SIKLIK",
  "name": "Ağırlık – Tekrarlanma sıklığı",
  "description": "oran",
  "parentCode": null,
  "value": 0.15,
  "isActive": true,
  "sortOrder": 23,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "W_VERI",
  "name": "Ağırlık – Veri erişilebilirliği",
  "description": "oran",
  "parentCode": null,
  "value": 0.15,
  "isActive": true,
  "sortOrder": 24,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "W_UYGULANABILIRLIK",
  "name": "Ağırlık – Teknik uygulanabilirlik",
  "description": "oran",
  "parentCode": null,
  "value": 0.15,
  "isActive": true,
  "sortOrder": 25,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "W_KAZANIM",
  "name": "Ağırlık – Beklenen kazanım",
  "description": "oran",
  "parentCode": null,
  "value": 0.2,
  "isActive": true,
  "sortOrder": 26,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "W_MALIYET",
  "name": "Ağırlık – Geliştirme/bakım maliyeti",
  "description": "oran",
  "parentCode": null,
  "value": 0.1,
  "isActive": true,
  "sortOrder": 27,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "B_ISYUKU",
  "name": "Puan bandı – yıllık iş yükü eşikleri (1→5)",
  "description": "saat",
  "parentCode": null,
  "value": [
   0,
   20,
   50,
   100,
   200
  ],
  "isActive": true,
  "sortOrder": 28,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "B_SIKLIK",
  "name": "Puan bandı – yıllık uygulama eşikleri (1→5)",
  "description": "adet",
  "parentCode": null,
  "value": [
   0,
   2,
   4,
   12,
   50
  ],
  "isActive": true,
  "sortOrder": 29,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "B_KAZANIM",
  "name": "Puan bandı – yıllık kazanım eşikleri (1→5)",
  "description": "saat",
  "parentCode": null,
  "value": [
   0,
   10,
   25,
   50,
   100
  ],
  "isActive": true,
  "sortOrder": 30,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "B_MALIYET",
  "name": "Puan bandı – geliştirme+bakım eşikleri (5→1)",
  "description": "saat",
  "parentCode": null,
  "value": [
   0,
   10,
   20,
   40,
   80
  ],
  "isActive": true,
  "sortOrder": 31,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "OPT_W_ORTAK",
  "name": "Optimizasyon – varsayılan sinerji oranı",
  "description": "oran",
  "parentCode": null,
  "value": 0.2,
  "isActive": true,
  "sortOrder": 32,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "MAX_IMPORT_MB",
  "name": "Import dosya boyutu sınırı (MB)",
  "description": "MB",
  "parentCode": null,
  "value": 10,
  "isActive": true,
  "sortOrder": 33,
  "isSystem": true
 },
 {
  "group": "SYS",
  "code": "MAX_IMPORT_ROWS",
  "name": "Import satır sınırı",
  "description": "satır",
  "parentCode": null,
  "value": 3000,
  "isActive": true,
  "sortOrder": 34,
  "isSystem": true
 },
 {
  "group": "SIKLIK",
  "code": "AD_HOC",
  "name": "Arızi",
  "description": "Tekil tarihli / ihtiyaç halinde kontrol",
  "parentCode": null,
  "value": {
   "tip": "Arızi",
   "aralik": 12,
   "carpan": 1,
   "ikinci": true,
   "donemSonu": 12
  },
  "isActive": true,
  "sortOrder": 99,
  "isSystem": false
 }
];

/** Genel gruplar + örnek Kontrol Alanı / Alt Alanı / Yöntemi seti (2026-12-05). */
export const DEFAULT_PLANNING_PARAMS: DefaultParam[] = [...BASE_PLANNING_PARAMS, ...EXAMPLE_CLASSIFICATION_PARAMS];
