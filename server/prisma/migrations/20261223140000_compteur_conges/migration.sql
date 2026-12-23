-- Compteur de congés : date de sortie, solde initial repris du bulletin de paie, ajustements avec motif, arrêts liés au travail.
-- CreateEnum
CREATE TYPE "LeaveUnit" AS ENUM ('OUVRABLES', 'OUVRES');

-- AlterTable
ALTER TABLE "Driver" ADD COLUMN     "leaveOpeningDays" DECIMAL(5,2),
ADD COLUMN     "leaveOpeningOn" DATE,
ADD COLUMN     "leaveOpeningUnit" "LeaveUnit",
ADD COLUMN     "leftOn" DATE;

-- AlterTable
ALTER TABLE "Leave" ADD COLUMN     "workRelated" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "LeaveAdjustment" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "effectiveOn" DATE NOT NULL,
    "days" DECIMAL(5,2) NOT NULL,
    "unit" "LeaveUnit" NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeaveAdjustment_driverId_effectiveOn_idx" ON "LeaveAdjustment"("driverId", "effectiveOn");

-- AddForeignKey
ALTER TABLE "LeaveAdjustment" ADD CONSTRAINT "LeaveAdjustment_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveAdjustment" ADD CONSTRAINT "LeaveAdjustment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Un solde initial a toujours sa date et son unité
ALTER TABLE "Driver" ADD CONSTRAINT "Driver_leaveOpening_check" CHECK (
  ("leaveOpeningDays" IS NULL AND "leaveOpeningOn" IS NULL AND "leaveOpeningUnit" IS NULL)
  OR ("leaveOpeningDays" IS NOT NULL AND "leaveOpeningOn" IS NOT NULL AND "leaveOpeningUnit" IS NOT NULL)
);
ALTER TABLE "Driver" ADD CONSTRAINT "Driver_leftOn_check" CHECK ("leftOn" IS NULL OR "hiredAt" IS NULL OR "leftOn" >= "hiredAt");
ALTER TABLE "LeaveAdjustment" ADD CONSTRAINT "LeaveAdjustment_check" CHECK ("days" <> 0 AND btrim("reason") <> '');

-- L'ancien solde (jours ouvrés, congés validés déjà déduits) devient le solde initial du jour :
-- on y remet les congés validés à venir, que le nouveau calcul déduira lui-même.
UPDATE "Driver" d SET
  "leaveOpeningDays" = d."leaveBalance" + COALESCE((
    SELECT sum(l."days") FROM "Leave" l
    WHERE l."driverId" = d."id" AND l."type" = 'CONGES_PAYES' AND l."status" = 'APPROVED' AND l."startDate" >= CURRENT_DATE), 0),
  "leaveOpeningOn" = CURRENT_DATE,
  "leaveOpeningUnit" = 'OUVRES'
WHERE d."leaveBalance" <> 0;
