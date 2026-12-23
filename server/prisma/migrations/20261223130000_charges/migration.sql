-- Charges de la société. Migration additive.
-- CreateEnum
CREATE TYPE "ChargePayment" AS ENUM ('CARD', 'TRANSFER', 'DIRECT_DEBIT', 'CHEQUE', 'CASH', 'OTHER');

-- CreateTable
CREATE TABLE "ChargeNature" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "inStructure" BOOLEAN NOT NULL DEFAULT true,
    "requiresComment" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChargeNature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Charge" (
    "id" TEXT NOT NULL,
    "spentOn" DATE NOT NULL,
    "natureId" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "amountTtcCents" INTEGER NOT NULL,
    "vatCents" INTEGER,
    "payment" "ChargePayment" NOT NULL,
    "paidBy" TEXT NOT NULL,
    "comment" TEXT,
    "receiptId" TEXT,
    "duplicateChecked" BOOLEAN NOT NULL DEFAULT false,
    "requestId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "cancelledById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Charge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Charge_receiptId_key" ON "Charge"("receiptId");

-- CreateIndex
CREATE UNIQUE INDEX "Charge_requestId_key" ON "Charge"("requestId");

-- CreateIndex
CREATE INDEX "Charge_spentOn_idx" ON "Charge"("spentOn");

-- CreateIndex
CREATE INDEX "Charge_spentOn_amountTtcCents_supplierKey_idx" ON "Charge"("spentOn", "amountTtcCents", "supplierKey");

-- AddForeignKey
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_natureId_fkey" FOREIGN KEY ("natureId") REFERENCES "ChargeNature"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "FileAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Montants positifs, TVA au plus égale au montant ; une annulation a toujours un motif
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_amount_check" CHECK ("amountTtcCents" > 0 AND ("vatCents" IS NULL OR ("vatCents" >= 0 AND "vatCents" < "amountTtcCents")));
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_cancel_check" CHECK (("cancelledAt" IS NULL) = ("cancelReason" IS NULL));

-- Natures par défaut : comprises dans les frais de structure tant que la comptabilité ne dit pas le contraire
INSERT INTO "ChargeNature" ("id", "label", "requiresComment", "position", "updatedAt") VALUES
  ('00000000-0000-4000-8000-0000000c0001', 'Repas', false, 1, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000c0002', 'Sortie', false, 2, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000c0003', 'Déplacement', false, 3, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000c0004', 'Fournitures', false, 4, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000c0005', 'Téléphone', false, 5, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000c0006', 'Abonnement', false, 6, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-0000000c0007', 'Autre', true, 7, CURRENT_TIMESTAMP);
