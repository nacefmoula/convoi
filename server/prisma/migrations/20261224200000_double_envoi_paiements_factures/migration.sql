-- Réponse du serveur perdue, puis bouton touché de nouveau : un seul paiement, un seul brouillon.
ALTER TABLE "Payment" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Payment_requestId_key" ON "Payment"("requestId");
ALTER TABLE "Invoice" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Invoice_requestId_key" ON "Invoice"("requestId");
ALTER TABLE "Quote" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Quote_requestId_key" ON "Quote"("requestId");
