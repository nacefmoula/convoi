-- Liaison Pennylane : file d'envoi et correspondance des fiches. Aucune table existante n'est modifiée.

-- CreateEnum
CREATE TYPE "PennylaneStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'ERROR');

-- CreateTable
CREATE TABLE "PennylaneItem" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT,
    "chargeId" TEXT,
    "status" "PennylaneStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "error" TEXT,
    "fileRemoteId" TEXT,
    "remoteId" TEXT,
    "sentAt" TIMESTAMP(3),
    "sentDigest" TEXT,
    "remoteStatus" TEXT,
    "remotePaid" BOOLEAN,
    "remoteDueCents" INTEGER,
    "remoteReadAt" TIMESTAMP(3),
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PennylaneItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PennylaneContact" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "supplierKey" TEXT,
    "remoteId" TEXT NOT NULL,
    "created" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PennylaneContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PennylaneItem_invoiceId_key" ON "PennylaneItem"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "PennylaneItem_chargeId_key" ON "PennylaneItem"("chargeId");

-- CreateIndex
CREATE INDEX "PennylaneItem_status_nextAttemptAt_idx" ON "PennylaneItem"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "PennylaneContact_clientId_key" ON "PennylaneContact"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "PennylaneContact_supplierKey_key" ON "PennylaneContact"("supplierKey");

-- AddForeignKey
ALTER TABLE "PennylaneItem" ADD CONSTRAINT "PennylaneItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PennylaneItem" ADD CONSTRAINT "PennylaneItem_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "Charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PennylaneContact" ADD CONSTRAINT "PennylaneContact_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Une ligne de la file concerne une facture (ou un avoir), ou une charge
ALTER TABLE "PennylaneItem" ADD CONSTRAINT "PennylaneItem_one_document" CHECK (num_nonnulls("invoiceId", "chargeId") = 1);
-- Envoyé = identifiant Pennylane connu
ALTER TABLE "PennylaneItem" ADD CONSTRAINT "PennylaneItem_sent_has_id" CHECK ("status" <> 'SENT' OR ("remoteId" IS NOT NULL AND "sentAt" IS NOT NULL));
ALTER TABLE "PennylaneContact" ADD CONSTRAINT "PennylaneContact_one_owner" CHECK (num_nonnulls("clientId", "supplierKey") = 1);
