-- Lettres de voiture : écarter un doublon, et reconnaître un même numéro tapé autrement. Ajout seulement.
ALTER TYPE "WaybillStatus" ADD VALUE 'DISCARDED';
ALTER TABLE "Waybill"
    ADD COLUMN "numberKey" TEXT,
    ADD COLUMN "discardedAt" TIMESTAMP(3),
    ADD COLUMN "discardedById" TEXT,
    ADD COLUMN "discardReason" TEXT,
    ADD COLUMN "distinctAt" TIMESTAMP(3);
UPDATE "Waybill" SET "numberKey" = NULLIF(regexp_replace(lower("number"), '[^a-z0-9]+', '', 'g'), '') WHERE "number" IS NOT NULL;
CREATE INDEX "Waybill_numberKey_idx" ON "Waybill"("numberKey");
CREATE INDEX "Waybill_driverId_scannedAt_idx" ON "Waybill"("driverId", "scannedAt");
ALTER TABLE "Waybill" ADD CONSTRAINT "Waybill_discardedById_fkey" FOREIGN KEY ("discardedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
