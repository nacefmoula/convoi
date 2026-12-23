-- Mètres de plancher (MPL) et groupage. Uniquement des ajouts : les missions existantes restent sans MPL ni groupe, leur coût ne change pas.
ALTER TABLE "Trailer" ADD COLUMN "usefulLengthM" DECIMAL(5,2) NOT NULL DEFAULT 13.60;
ALTER TABLE "Trailer" ADD CONSTRAINT "Trailer_usefulLengthM_check" CHECK ("usefulLengthM" > 0);

CREATE TABLE "LoadGroup" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LoadGroup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LoadGroup_reference_key" ON "LoadGroup"("reference");

ALTER TABLE "Mission" ADD COLUMN "loadingMeters" DECIMAL(5,2);
ALTER TABLE "Mission" ADD COLUMN "loadGroupId" TEXT;
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_loadingMeters_check" CHECK ("loadingMeters" IS NULL OR "loadingMeters" > 0);
CREATE INDEX "Mission_loadGroupId_idx" ON "Mission"("loadGroupId");
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_loadGroupId_fkey" FOREIGN KEY ("loadGroupId") REFERENCES "LoadGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Waybill" ADD COLUMN "loadingMeters" DECIMAL(5,2);
ALTER TABLE "QuoteLine" ADD COLUMN "loadingMeters" DECIMAL(5,2);
ALTER TABLE "InvoiceLine" ADD COLUMN "loadingMeters" DECIMAL(5,2);
