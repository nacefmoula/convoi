-- Origine des km prévus d'une mission (calculés par itinéraire ou saisis). Colonne additive : les missions existantes restent à NULL.
CREATE TYPE "KmSource" AS ENUM ('ROUTE', 'MANUAL');
ALTER TABLE "Mission" ADD COLUMN "plannedKmSource" "KmSource";
