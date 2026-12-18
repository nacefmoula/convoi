-- Résultat de gestion : transport prévu et réel sur la mission, camion et remorque figés à la livraison,
-- coût HT des interventions (pannes, maintenance). Colonnes facultatives : migration additive.
-- AlterTable
ALTER TABLE "Breakdown" ADD COLUMN     "costHtCents" INTEGER;

-- AlterTable
ALTER TABLE "MaintenanceRequest" ADD COLUMN     "costHtCents" INTEGER;

-- AlterTable
ALTER TABLE "Mission" ADD COLUMN     "actualDays" INTEGER,
ADD COLUMN     "actualKm" INTEGER,
ADD COLUMN     "actualTollsCents" INTEGER,
ADD COLUMN     "actualsFrozenAt" TIMESTAMP(3),
ADD COLUMN     "costCalculationId" TEXT,
ADD COLUMN     "plannedDays" INTEGER,
ADD COLUMN     "plannedKm" INTEGER,
ADD COLUMN     "plannedTollsCents" INTEGER,
ADD COLUMN     "trailerId" TEXT,
ADD COLUMN     "truckId" TEXT;

-- CreateIndex
CREATE INDEX "Mission_truckId_idx" ON "Mission"("truckId");

-- AddForeignKey
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_costCalculationId_fkey" FOREIGN KEY ("costCalculationId") REFERENCES "CostCalculation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_truckId_fkey" FOREIGN KEY ("truckId") REFERENCES "Truck"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_trailerId_fkey" FOREIGN KEY ("trailerId") REFERENCES "Trailer"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Valeurs positives ou nulles
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_transport_positive" CHECK (
  COALESCE("plannedKm", 0) >= 0 AND COALESCE("plannedDays", 0) >= 0 AND COALESCE("plannedTollsCents", 0) >= 0
  AND COALESCE("actualKm", 0) >= 0 AND COALESCE("actualDays", 0) >= 0 AND COALESCE("actualTollsCents", 0) >= 0
);
ALTER TABLE "Breakdown" ADD CONSTRAINT "Breakdown_cost_positive" CHECK ("costHtCents" IS NULL OR "costHtCents" >= 0);
ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_cost_positive" CHECK ("costHtCents" IS NULL OR "costHtCents" >= 0);
