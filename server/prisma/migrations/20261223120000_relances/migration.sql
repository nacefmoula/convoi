-- Relances des factures. Migration additive : aucune donnée existante n'est modifiée.
-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('SENDING', 'SENT', 'FAILED', 'PREPARED');

-- AlterEnum
ALTER TYPE "AlertType" ADD VALUE 'INVOICE_LIMITATION';

-- AlterTable
ALTER TABLE "Alert" ADD COLUMN     "deadline" DATE,
ADD COLUMN     "invoiceId" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "disputeReason" TEXT,
ADD COLUMN     "disputedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "InvoiceReminder" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'SENDING',
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "toEmail" TEXT,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "daysLate" INTEGER NOT NULL,
    "amountDueCents" INTEGER NOT NULL,
    "penaltyCents" INTEGER,
    "feeCents" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "letterId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceReminder_letterId_key" ON "InvoiceReminder"("letterId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceReminder_invoiceId_level_key" ON "InvoiceReminder"("invoiceId", "level");

-- AddForeignKey
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_letterId_fkey" FOREIGN KEY ("letterId") REFERENCES "FileAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Quatre niveaux, un montant réclamé toujours positif, et une mise en demeure qui n'est jamais un e-mail
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_level_check" CHECK ("level" BETWEEN 1 AND 4);
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_amount_check" CHECK ("amountDueCents" > 0);
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_letter_check" CHECK ("level" < 4 OR "toEmail" IS NULL);
