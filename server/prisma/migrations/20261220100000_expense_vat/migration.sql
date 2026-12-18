-- TVA d'une note de frais (facultative) : sert à calculer le montant HT dans le résultat de gestion.
ALTER TABLE "Expense" ADD COLUMN "vatAmount" DECIMAL(10,2);
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_vatAmount_check" CHECK ("vatAmount" IS NULL OR ("vatAmount" >= 0 AND "vatAmount" <= "amountTtc"));
