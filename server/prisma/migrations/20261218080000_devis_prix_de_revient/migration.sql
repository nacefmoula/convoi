-- Devis : une ligne peut être reliée à un calcul de trajet (colonne facultative, aucune donnée existante modifiée)
ALTER TABLE "QuoteLine" ADD COLUMN "costCalculationId" TEXT;

-- CreateIndex
CREATE INDEX "QuoteLine_costCalculationId_idx" ON "QuoteLine"("costCalculationId");

-- AddForeignKey : un calcul relié à un devis ne se supprime pas
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_costCalculationId_fkey" FOREIGN KEY ("costCalculationId") REFERENCES "CostCalculation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
