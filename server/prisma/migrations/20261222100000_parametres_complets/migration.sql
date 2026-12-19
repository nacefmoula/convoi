-- Catégories de frais paramétrables. Migration additive : les six catégories d'origine sont reprises telles quelles.
CREATE TABLE "ExpenseCategoryOption" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "system" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExpenseCategoryOption_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExpenseCategoryOption_code_key" ON "ExpenseCategoryOption"("code");

INSERT INTO "ExpenseCategoryOption" ("id", "code", "label", "active", "system", "position", "updatedAt") VALUES
  ('00000000-0000-4000-8000-0000000e0001', 'PEAGE', 'Péage', true, true, 1, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000e0002', 'CARBURANT', 'Carburant', true, true, 2, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000e0003', 'REPAS', 'Repas', true, true, 3, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000e0004', 'HEBERGEMENT', 'Hébergement', true, true, 4, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000e0005', 'PARKING', 'Parking', true, true, 5, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000e0006', 'AUTRE', 'Autre', true, true, 6, CURRENT_TIMESTAMP);

ALTER TABLE "Expense" ADD COLUMN "customCategoryId" TEXT;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_customCategoryId_fkey" FOREIGN KEY ("customCategoryId") REFERENCES "ExpenseCategoryOption"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Expense_customCategoryId_idx" ON "Expense"("customCategoryId");
