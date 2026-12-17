-- Rendez-vous échus : issues « absent » et « reporté » (le report crée un nouveau rendez-vous lié). Ajouts seulement.
ALTER TYPE "AppointmentStatus" ADD VALUE 'ABSENT';
ALTER TYPE "AppointmentStatus" ADD VALUE 'POSTPONED';

ALTER TABLE "Appointment"
  ADD COLUMN "closedAt" TIMESTAMP(3),
  ADD COLUMN "closeNote" TEXT,
  ADD COLUMN "postponedFromId" TEXT;

CREATE UNIQUE INDEX "Appointment_postponedFromId_key" ON "Appointment"("postponedFromId");
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_postponedFromId_fkey" FOREIGN KEY ("postponedFromId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
