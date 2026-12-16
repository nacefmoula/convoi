-- Transport routier de marchandises : 30 jours au plus après l'émission (Code de commerce, L441-11 II 5°)
UPDATE "Client" SET "paymentTermsDays" = 30 WHERE "paymentTermsDays" > 30;
UPDATE "Contract" SET "paymentTermsDays" = 30 WHERE "paymentTermsDays" > 30;
ALTER TABLE "Client" ADD CONSTRAINT "Client_payment_terms_max" CHECK ("paymentTermsDays" BETWEEN 0 AND 30);
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_payment_terms_max" CHECK ("paymentTermsDays" BETWEEN 0 AND 30);

-- Bloc « société » déjà enregistré : nouvelles valeurs par défaut, sans toucher à une valeur modifiée
UPDATE "AppSetting" SET "value" = jsonb_set("value", '{name}', '"CONVOI"')
  WHERE "key" = 'company' AND "value"->>'name' = 'Convoi';
UPDATE "AppSetting" SET "value" = jsonb_set("value", '{recoveryFee}', '"40 €"')
  WHERE "key" = 'company' AND "value"->>'recoveryFee' = 'À COMPLÉTER';
