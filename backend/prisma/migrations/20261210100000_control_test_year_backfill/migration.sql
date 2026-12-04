-- Kontrol testlerinde boş kalan yıl alanı planlanan tarihten doldurulur.
-- Neden: elle oluşturulan (AD_HOC) testler `year` olmadan kaydediliyordu; Kontrol Testi listesi,
-- Dönem Kontrolleri ve raporlar `year` ile süzdüğü için bu testler hiçbir yıl görünümünde çıkmıyordu.
-- Yalnız boş alanlar güncellenir; dolu yıl değerleri, durumlar ve diğer alanlar değişmez.
UPDATE "ControlTest"
SET "year" = EXTRACT(YEAR FROM "plannedDate")::int
WHERE "year" IS NULL;
