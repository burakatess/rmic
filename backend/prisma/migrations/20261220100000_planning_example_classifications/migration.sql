-- Örnek Kontrol Alanı / Alt Alanı / Yöntemi parametreleri (kullanıcı kararı 2026-12-05).
-- Yalnız ilgili grubu (ALAN, ALTALAN, YONTEM) HİÇ kaydı olmayan mevcut planlama yıllarına eklenir; dolu gruplara,
-- kurumun girdiği değerlere dokunulmaz. Liste src/modules/controls/planning/planning-example-params.ts ile aynıdır.
-- Geri alma: down.sql (yalnız bu migration'ın eklediği ve hiçbir kontrolde kullanılmayan kodları siler).
WITH examples("group", code, name, "parentCode", "sortOrder") AS (VALUES
    ('ALAN', 'ALN01', 'Erişim Yönetimi', NULL, 1),
    ('ALAN', 'ALN02', 'Değişiklik Yönetimi', NULL, 2),
    ('ALAN', 'ALN03', 'Yedekleme ve Kurtarma', NULL, 3),
    ('ALAN', 'ALN04', 'İş Sürekliliği ve Felaket Kurtarma', NULL, 4),
    ('ALAN', 'ALN05', 'Güvenlik İzleme ve Olay Yönetimi', NULL, 5),
    ('ALAN', 'ALN06', 'Ağ ve Altyapı Güvenliği', NULL, 6),
    ('ALAN', 'ALN07', 'BT Operasyonları', NULL, 7),
    ('ALAN', 'ALN08', 'Veri Güvenliği ve KVKK', NULL, 8),
    ('ALAN', 'ALN09', 'Dış Hizmet ve Tedarikçi Yönetimi', NULL, 9),
    ('ALAN', 'ALN10', 'BT Yönetişimi ve Uyum', NULL, 10),
    ('ALTALAN', 'ALT0101', 'Kullanıcı hesap yönetimi', 'ALN01', 1),
    ('ALTALAN', 'ALT0102', 'Ayrıcalıklı erişim', 'ALN01', 2),
    ('ALTALAN', 'ALT0103', 'Erişim gözden geçirme', 'ALN01', 3),
    ('ALTALAN', 'ALT0104', 'Kimlik doğrulama / MFA', 'ALN01', 4),
    ('ALTALAN', 'ALT0201', 'Uygulama değişiklikleri', 'ALN02', 1),
    ('ALTALAN', 'ALT0202', 'Altyapı / konfigürasyon değişiklikleri', 'ALN02', 2),
    ('ALTALAN', 'ALT0203', 'Acil değişiklikler', 'ALN02', 3),
    ('ALTALAN', 'ALT0301', 'Yedekleme işleri', 'ALN03', 1),
    ('ALTALAN', 'ALT0302', 'Geri dönüş testleri', 'ALN03', 2),
    ('ALTALAN', 'ALT0303', 'Yedek saklama', 'ALN03', 3),
    ('ALTALAN', 'ALT0401', 'İSP / FKM testleri', 'ALN04', 1),
    ('ALTALAN', 'ALT0402', 'Felaket kurtarma merkezi', 'ALN04', 2),
    ('ALTALAN', 'ALT0501', 'Log yönetimi / SIEM', 'ALN05', 1),
    ('ALTALAN', 'ALT0502', 'Olay müdahalesi', 'ALN05', 2),
    ('ALTALAN', 'ALT0503', 'Zafiyet yönetimi', 'ALN05', 3),
    ('ALTALAN', 'ALT0504', 'Zararlı yazılım / EDR', 'ALN05', 4),
    ('ALTALAN', 'ALT0601', 'Güvenlik duvarı kuralları', 'ALN06', 1),
    ('ALTALAN', 'ALT0602', 'Uzaktan erişim / VPN', 'ALN06', 2),
    ('ALTALAN', 'ALT0603', 'Sistem sıkılaştırma', 'ALN06', 3),
    ('ALTALAN', 'ALT0604', 'Yama yönetimi', 'ALN06', 4),
    ('ALTALAN', 'ALT0701', 'İş zamanlama (batch)', 'ALN07', 1),
    ('ALTALAN', 'ALT0702', 'Kapasite ve performans', 'ALN07', 2),
    ('ALTALAN', 'ALT0703', 'Olay / problem yönetimi', 'ALN07', 3),
    ('ALTALAN', 'ALT0801', 'Veri sınıflandırma', 'ALN08', 1),
    ('ALTALAN', 'ALT0802', 'Veri maskeleme', 'ALN08', 2),
    ('ALTALAN', 'ALT0803', 'Veri imha', 'ALN08', 3),
    ('ALTALAN', 'ALT0901', 'Dış hizmet risk değerlendirmesi', 'ALN09', 1),
    ('ALTALAN', 'ALT0902', 'Sözleşme ve SLA izleme', 'ALN09', 2),
    ('ALTALAN', 'ALT1001', 'Politika ve prosedürler', 'ALN10', 1),
    ('ALTALAN', 'ALT1002', 'Mevzuat uyumu', 'ALN10', 2),
    ('ALTALAN', 'ALT1003', 'Eğitim ve farkındalık', 'ALN10', 3),
    ('YONTEM', 'YNT01', 'Doküman inceleme', NULL, 1),
    ('YONTEM', 'YNT02', 'Örneklem testi', NULL, 2),
    ('YONTEM', 'YNT03', 'Sistem / konfigürasyon inceleme', NULL, 3),
    ('YONTEM', 'YNT04', 'Yetki listesi inceleme', NULL, 4),
    ('YONTEM', 'YNT05', 'Log / sistem çıktısı inceleme', NULL, 5),
    ('YONTEM', 'YNT06', 'Gözlem', NULL, 6),
    ('YONTEM', 'YNT07', 'Görüşme', NULL, 7),
    ('YONTEM', 'YNT08', 'Yeniden uygulama', NULL, 8)
), targets AS (
    SELECT y.year, e.*
    FROM "PlanningYear" y CROSS JOIN examples e
    WHERE NOT EXISTS (SELECT 1 FROM "PlanningParameter" p WHERE p.year = y.year AND p."group" = e."group")
), inserted AS (
    INSERT INTO "PlanningParameter" ("id", "year", "group", "code", "name", "parentCode", "isActive", "isSystem", "sortOrder", "createdAt", "updatedAt")
    SELECT 'pp_' || md5(random()::text || clock_timestamp()::text || t.year || t."group" || t.code), t.year, t."group", t.code, t.name, t."parentCode",
           true, false, t."sortOrder", now(), now()
    FROM targets t
    ON CONFLICT ("year", "group", "code") DO NOTHING
    RETURNING year, "group"
)
INSERT INTO "AuditLog" ("id", "action", "entityType", "entityId", "newValue", "actorType", "createdAt")
SELECT 'pp_audit_' || md5(random()::text || clock_timestamp()::text || i.year), 'PLANNING_PARAM_EXAMPLES_ADD', 'PlanningYear', i.year::text,
       jsonb_build_object('migration', '20261220100000_planning_example_classifications', 'counts', jsonb_object_agg(i."group", i.n)),
       'SYSTEM', now()
FROM (SELECT year, "group", count(*) AS n FROM inserted GROUP BY year, "group") i
GROUP BY i.year;
