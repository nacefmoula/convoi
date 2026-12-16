-- Suivi des notes de frais : qui a décidé, quand, date du remboursement, et protection contre un double envoi
ALTER TABLE "Expense" ADD COLUMN "decidedById" TEXT,
  ADD COLUMN "decidedAt" TIMESTAMP(3),
  ADD COLUMN "reimbursedAt" TIMESTAMP(3),
  ADD COLUMN "requestId" TEXT;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Expense_requestId_key" ON "Expense"("requestId");
CREATE INDEX "Expense_driverId_spentAt_idx" ON "Expense"("driverId", "spentAt");
CREATE INDEX "Expense_status_createdAt_idx" ON "Expense"("status", "createdAt");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_amount_check" CHECK ("amountTtc" > 0);
