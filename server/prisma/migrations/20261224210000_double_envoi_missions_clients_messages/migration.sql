-- Réponse du serveur perdue, puis bouton touché de nouveau : une seule mission, un seul client, un seul message, un seul ajustement de congés.
ALTER TABLE "Mission" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Mission_requestId_key" ON "Mission"("requestId");
ALTER TABLE "Client" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Client_requestId_key" ON "Client"("requestId");
ALTER TABLE "Message" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Message_requestId_key" ON "Message"("requestId");
ALTER TABLE "LeaveAdjustment" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "LeaveAdjustment_requestId_key" ON "LeaveAdjustment"("requestId");
