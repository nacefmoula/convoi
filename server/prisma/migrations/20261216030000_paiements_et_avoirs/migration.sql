-- Suivi des règlements et des avoirs
ALTER TABLE "Invoice" ADD COLUMN "creditReason" TEXT,
ADD COLUMN "creditedTtc" DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "paidOn" DATE NOT NULL,
    "method" TEXT,
    "reference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Payment_invoiceId_idx" ON "Payment"("invoiceId");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Un numéro si et seulement si la facture est émise
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_number_when_issued" CHECK (("status" = 'ISSUED') = ("number" IS NOT NULL));
