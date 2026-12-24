-- Données personnelles (audit n° 31).
-- 1. Conducteur parti dont l'identité et les données RH ont été effacées
ALTER TABLE "Driver" ADD COLUMN "anonymizedAt" TIMESTAMP(3);

-- 2. Une note RH supprimée ne doit pas survivre dans le journal : la trace (qui, quand) reste, le texte part
UPDATE "AuditLog" a SET "before" = a."before" - 'body', "after" = a."after" - 'body'
WHERE a."entity" = 'DriverNote' AND NOT EXISTS (SELECT 1 FROM "DriverNote" n WHERE n."id" = a."entityId");
