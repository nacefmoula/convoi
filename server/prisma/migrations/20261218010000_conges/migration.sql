-- Qui a validé ou refusé un congé, et recherches par période
ALTER TABLE "Leave" ADD COLUMN "decidedById" TEXT;
ALTER TABLE "Leave" ADD CONSTRAINT "Leave_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Leave_driverId_startDate_idx" ON "Leave"("driverId", "startDate");
CREATE INDEX "Leave_status_startDate_idx" ON "Leave"("status", "startDate");
-- Dernier rempart : un congé a une durée, et un solde n'est jamais négatif
ALTER TABLE "Leave" ADD CONSTRAINT "Leave_period_check" CHECK ("endDate" >= "startDate" AND "days" > 0);
ALTER TABLE "Driver" ADD CONSTRAINT "Driver_leaveBalance_check" CHECK ("leaveBalance" >= 0);
