-- Affectation posée par l'exploitation : le conducteur ne peut pas la remplacer.
ALTER TABLE "Assignment" ADD COLUMN "byOffice" BOOLEAN NOT NULL DEFAULT false;

-- Existant : celles créées par un compte du bureau (d'après le journal d'audit) ou par forçage.
UPDATE "Assignment" SET "byOffice" = true
WHERE "forced" = true
   OR "id" IN (
     SELECT a."entityId" FROM "AuditLog" a JOIN "User" u ON u."id" = a."userId"
     WHERE a."entity" = 'Assignment' AND a."action" = 'CREATE' AND u."role" <> 'CONDUCTEUR'
   );
