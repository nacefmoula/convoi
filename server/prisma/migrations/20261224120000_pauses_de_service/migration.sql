-- Toutes les pauses d'un service (seule la dernière était connue). Ajout seulement : aucune donnée existante n'est modifiée.
CREATE TABLE "DutyPause" (
    "id" TEXT NOT NULL,
    "dutySessionId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "DutyPause_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DutyPause_dutySessionId_idx" ON "DutyPause"("dutySessionId");
ALTER TABLE "DutyPause" ADD CONSTRAINT "DutyPause_dutySessionId_fkey" FOREIGN KEY ("dutySessionId") REFERENCES "DutySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reprise de la dernière pause connue de chaque service
INSERT INTO "DutyPause" ("id", "dutySessionId", "startedAt", "endedAt")
SELECT gen_random_uuid()::text, "id", "pausedAt", COALESCE("resumedAt", "endedAt")
FROM "DutySession" WHERE "pausedAt" IS NOT NULL;
