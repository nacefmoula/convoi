-- Résultat de gestion plus juste (audit n° 21, 22 et 51).

-- 1. Jours du CONDUCTEUR, s'ils diffèrent de ceux du camion (deux conducteurs sur un camion, ou deux camions dans la journée)
ALTER TABLE "Mission" ADD COLUMN "actualDriverDays" INTEGER;

-- 2. Catégorie de frais ajoutée : déjà comprise dans le prix de revient estimé (jamais comptée deux fois)
ALTER TABLE "ExpenseCategoryOption" ADD COLUMN "includedInEstimate" BOOLEAN NOT NULL DEFAULT false;
UPDATE "ExpenseCategoryOption" SET "includedInEstimate" = true WHERE "system" AND "code" IN ('CARBURANT', 'PEAGE', 'REPAS', 'HEBERGEMENT');

-- 3. Camion retiré : premier jour où il ne fait plus partie du parc. Ses jours passés restent comptés.
ALTER TABLE "Truck" ADD COLUMN "retiredOn" DATE;
-- Camions déjà retirés : lendemain de la restitution, sinon jour du retrait d'après le journal, sinon dernière modification
UPDATE "Truck" t SET "retiredOn" = COALESCE(
  (SELECT s."leaseEndedOn" + 1 FROM "VehicleCostSheet" s WHERE s."truckId" = t."id" AND s."leaseOutcome" = 'RETURNED'),
  (SELECT (max(a."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Paris')::date FROM "AuditLog" a
    WHERE a."entity" = 'Truck' AND a."entityId" = t."id" AND a."after"->>'status' = 'RETIRED' AND a."before"->>'status' IS DISTINCT FROM 'RETIRED'),
  (t."updatedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Paris')::date
) WHERE t."status" = 'RETIRED';
