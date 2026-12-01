-- Kullanıcı silme: işlem geçmişi olan kullanıcı tamamen silinmez, "silindi" olarak işaretlenir
-- (listelerden ve seçimlerden çıkar, giriş yapamaz; adı geçmiş kayıtlarda kalır).
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
CREATE INDEX "User_deletedAt_idx" ON "User"("deletedAt");
