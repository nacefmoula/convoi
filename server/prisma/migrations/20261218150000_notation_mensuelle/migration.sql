-- Notation mensuelle : on garde qui a saisi la note. Ajouts seulement.
ALTER TABLE "MonthlyRating" ADD COLUMN "ratedById" TEXT;
CREATE INDEX "MonthlyRating_month_idx" ON "MonthlyRating"("month");
ALTER TABLE "MonthlyRating" ADD CONSTRAINT "MonthlyRating_ratedById_fkey" FOREIGN KEY ("ratedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
