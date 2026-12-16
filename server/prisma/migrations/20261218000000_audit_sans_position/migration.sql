-- Les positions GPS n'ont rien à faire dans le journal : elles y survivaient à la purge des 60 jours.
-- Elles n'y figuraient qu'au premier niveau (alertes « GPS coupé » et anciens SOS).
UPDATE "AuditLog"
SET "before" = "before" - '{latitude,longitude,speedKmh,heading,accuracyM}'::text[],
    "after" = "after" - '{latitude,longitude,speedKmh,heading,accuracyM}'::text[]
WHERE "before" ?| '{latitude,longitude,speedKmh,heading,accuracyM}'::text[]
   OR "after" ?| '{latitude,longitude,speedKmh,heading,accuracyM}'::text[];
