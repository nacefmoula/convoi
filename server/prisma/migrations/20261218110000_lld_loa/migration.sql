-- LLD / LOA : contrat porté par la fiche coûts du véhicule, documents du contrat, alerte de fin de contrat.
-- Uniquement des ajouts (colonnes facultatives, valeurs d'énumération) : aucune donnée modifiée.
ALTER TYPE "VehicleDocumentType" ADD VALUE 'CONTRAT_LOCATION';
ALTER TYPE "VehicleDocumentType" ADD VALUE 'ECHEANCIER_LOCATION';
ALTER TYPE "VehicleDocumentType" ADD VALUE 'AVENANT_LOCATION';
ALTER TYPE "AlertType" ADD VALUE 'LEASE_END';

-- AlterTable
ALTER TABLE "VehicleCostSheet" ADD COLUMN "lessor" TEXT,
ADD COLUMN "contractNumber" TEXT,
ADD COLUMN "rentStartDate" DATE,
ADD COLUMN "contractKm" INTEGER,
ADD COLUMN "contractStartKm" INTEGER,
ADD COLUMN "extraKmMc" INTEGER,
ADD COLUMN "contactName" TEXT,
ADD COLUMN "contactPhone" TEXT,
ADD COLUMN "contactEmail" TEXT;

-- AlterTable
ALTER TABLE "Alert" ADD COLUMN "costSheetId" TEXT;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_costSheetId_fkey" FOREIGN KEY ("costSheetId") REFERENCES "VehicleCostSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
