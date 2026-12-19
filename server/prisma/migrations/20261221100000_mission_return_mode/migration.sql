-- Retour d'une mission dans le coût réel : à vide (par défaut), chargé ou taux moyen. Colonnes additives.
ALTER TABLE "Mission" ADD COLUMN "returnMode" "CostReturnMode" NOT NULL DEFAULT 'VIDE';
ALTER TABLE "Mission" ADD COLUMN "returnLoadedKm" INTEGER;
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_returnLoadedKm_check" CHECK ("returnLoadedKm" IS NULL OR "returnLoadedKm" >= 0);
