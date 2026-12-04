# Yazı tipleri

PDF raporlarında Türkçe karakterler (ç, ğ, ı, İ, ö, ş, ü) için gömülen yazı tipi.

- `NotoSans-Regular.ttf`, `NotoSans-Bold.ttf` — Noto Sans (The Noto Project Authors), SIL Open Font License 1.1 (`OFL.txt`).
- Kaynak: npm `@expo-google-fonts/noto-sans@0.4.2` paketindeki `NotoSans_400Regular.ttf` ve `NotoSans_700Bold.ttf` (değiştirilmeden, yalnız yeniden adlandırıldı).
- Docker üretim imajına `COPY assets ./assets` ile girer; kod `process.cwd()/assets/fonts` altından okur.
