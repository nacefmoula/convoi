-- RDV, avertissements et planification FCO. Ajouts seulement : rien n'est modifié ni supprimé.
CREATE TYPE "AppointmentKind" AS ENUM ('EVALUATION', 'FCO', 'MEDICAL', 'OTHER');
CREATE TYPE "AppointmentStatus" AS ENUM ('PLANNED', 'DONE', 'CANCELLED');

ALTER TABLE "Message" ADD COLUMN "confidential" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Appointment"
  ADD COLUMN "kind" "AppointmentKind" NOT NULL DEFAULT 'OTHER',
  ADD COLUMN "status" "AppointmentStatus" NOT NULL DEFAULT 'PLANNED',
  ADD COLUMN "createdById" TEXT,
  ADD COLUMN "messageId" TEXT,
  ADD COLUMN "sentAt" TIMESTAMP(3),
  ADD COLUMN "doneAt" TIMESTAMP(3),
  ADD COLUMN "cancelReason" TEXT,
  ADD COLUMN "documentId" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Warning"
  ADD COLUMN "documentHandedOn" DATE,
  ADD COLUMN "createdById" TEXT,
  ADD COLUMN "messageId" TEXT,
  ADD COLUMN "sentAt" TIMESTAMP(3),
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "archivedById" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "Appointment_messageId_key" ON "Appointment"("messageId");
CREATE INDEX "Appointment_driverId_scheduledAt_idx" ON "Appointment"("driverId", "scheduledAt");
CREATE INDEX "Appointment_kind_status_idx" ON "Appointment"("kind", "status");
CREATE UNIQUE INDEX "Warning_messageId_key" ON "Warning"("messageId");
CREATE INDEX "Warning_driverId_occurredAt_idx" ON "Warning"("driverId", "occurredAt");

ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "DriverDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Warning" ADD CONSTRAINT "Warning_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Warning" ADD CONSTRAINT "Warning_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Warning" ADD CONSTRAINT "Warning_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
