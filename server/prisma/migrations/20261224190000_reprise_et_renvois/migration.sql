-- Mission commencée par un conducteur puis reprise par un autre : heure de la reprise.
ALTER TABLE "Mission" ADD COLUMN "relayedAt" TIMESTAMP(3);

-- État des lieux renvoyé après une coupure de réseau : un seul enregistrement.
ALTER TABLE "Inspection" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Inspection_requestId_key" ON "Inspection"("requestId");
