-- Fin de contrat LLD / LOA : restitué ou acheté. Ajouts seulement, rien n'est modifié ni supprimé.
CREATE TYPE "LeaseOutcome" AS ENUM ('RETURNED', 'PURCHASED');

ALTER TABLE "VehicleCostSheet"
  ADD COLUMN "leaseOutcome" "LeaseOutcome",
  ADD COLUMN "leaseEndedOn" DATE,
  ADD COLUMN "leaseEndNote" TEXT,
  ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
