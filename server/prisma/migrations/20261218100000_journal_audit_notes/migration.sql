-- Notes internes RH sur les conducteurs (table nouvelle) et index du journal d'audit (aucune donnée modifiée)
-- CreateTable
CREATE TABLE "DriverNote" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DriverNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DriverNote_driverId_createdAt_idx" ON "DriverNote"("driverId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "DriverNote" ADD CONSTRAINT "DriverNote_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriverNote" ADD CONSTRAINT "DriverNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
