-- Pannes : catégorie fixe, suivi par le parc, protection contre un double envoi
CREATE TYPE "BreakdownCategory" AS ENUM ('FREINS', 'PNEU', 'MOTEUR', 'ECLAIRAGE', 'ATTELAGE', 'CARROSSERIE', 'AUTRE');
ALTER TABLE "Breakdown"
  ALTER COLUMN "category" TYPE "BreakdownCategory" USING (
    CASE WHEN upper("category") IN ('FREINS', 'PNEU', 'MOTEUR', 'ECLAIRAGE', 'ATTELAGE', 'CARROSSERIE') THEN upper("category") ELSE 'AUTRE' END
  )::"BreakdownCategory",
  ADD COLUMN "handledById" TEXT,
  ADD COLUMN "resolution" TEXT,
  ADD COLUMN "requestId" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN "handledById" TEXT, ADD COLUMN "requestId" TEXT;
ALTER TABLE "Alert" ADD COLUMN "breakdownId" TEXT, ADD COLUMN "maintenanceRequestId" TEXT;

CREATE UNIQUE INDEX "Breakdown_requestId_key" ON "Breakdown"("requestId");
CREATE INDEX "Breakdown_status_createdAt_idx" ON "Breakdown"("status", "createdAt");
CREATE INDEX "Breakdown_truckId_idx" ON "Breakdown"("truckId");
CREATE INDEX "Breakdown_trailerId_idx" ON "Breakdown"("trailerId");
CREATE UNIQUE INDEX "MaintenanceRequest_requestId_key" ON "MaintenanceRequest"("requestId");
CREATE INDEX "MaintenanceRequest_status_createdAt_idx" ON "MaintenanceRequest"("status", "createdAt");
CREATE INDEX "MaintenanceRequest_truckId_idx" ON "MaintenanceRequest"("truckId");
CREATE INDEX "MaintenanceRequest_trailerId_idx" ON "MaintenanceRequest"("trailerId");
CREATE UNIQUE INDEX "Alert_breakdownId_key" ON "Alert"("breakdownId");
CREATE UNIQUE INDEX "Alert_maintenanceRequestId_key" ON "Alert"("maintenanceRequestId");

ALTER TABLE "Breakdown" ADD CONSTRAINT "Breakdown_handledById_fkey" FOREIGN KEY ("handledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_handledById_fkey" FOREIGN KEY ("handledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_breakdownId_fkey" FOREIGN KEY ("breakdownId") REFERENCES "Breakdown"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_maintenanceRequestId_fkey" FOREIGN KEY ("maintenanceRequestId") REFERENCES "MaintenanceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Un camion ou une remorque, jamais les deux
ALTER TABLE "Breakdown" ADD CONSTRAINT "Breakdown_one_vehicle" CHECK (num_nonnulls("truckId", "trailerId") = 1);
ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_one_vehicle" CHECK (num_nonnulls("truckId", "trailerId") = 1);
