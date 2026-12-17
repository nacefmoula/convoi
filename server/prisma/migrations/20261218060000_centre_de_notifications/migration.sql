-- Centre de notifications : état de lecture et masquage, propre à chaque utilisateur. Table ajoutée seulement.

-- CreateTable
CREATE TABLE "AlertUserState" (
    "userId" TEXT NOT NULL,
    "alertId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "hiddenAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertUserState_pkey" PRIMARY KEY ("userId","alertId")
);

-- CreateIndex
CREATE INDEX "AlertUserState_alertId_idx" ON "AlertUserState"("alertId");

-- AddForeignKey
ALTER TABLE "AlertUserState" ADD CONSTRAINT "AlertUserState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertUserState" ADD CONSTRAINT "AlertUserState_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE CASCADE ON UPDATE CASCADE;
