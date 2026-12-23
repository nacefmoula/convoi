-- Corrections de l'audit avant mise en production. Colonnes facultatives : aucune donnée existante n'est modifiée.

-- Lettre de voiture : identifiant choisi par l'application, un renvoi après coupure ne crée pas de doublon
ALTER TABLE "Waybill" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Waybill_requestId_key" ON "Waybill"("requestId");

-- Mission : km d'un relevé GPS incomplet, gardés à part du réel
ALTER TABLE "Mission" ADD COLUMN "gpsPartialKm" INTEGER;
