-- Matériels : fiches, affectations aux camions et remorques, contrôles périodiques, alerte de contrôle.
-- Uniquement des ajouts (tables, colonne facultative, valeur d'énumération) : aucune donnée modifiée.
-- CreateEnum
CREATE TYPE "EquipmentCategory" AS ENUM ('STRAPS', 'CHAINS', 'EXTINGUISHER', 'PALLET_JACK', 'VEST', 'OTHER');

-- CreateEnum
CREATE TYPE "EquipmentCondition" AS ENUM ('NEW', 'GOOD', 'WORN', 'OUT_OF_SERVICE');

-- AlterEnum
ALTER TYPE "AlertType" ADD VALUE 'EQUIPMENT_CONTROL';

-- AlterTable
ALTER TABLE "Alert" ADD COLUMN     "equipmentId" TEXT;

-- CreateTable
CREATE TABLE "Equipment" (
    "id" TEXT NOT NULL,
    "category" "EquipmentCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "serialNumber" TEXT,
    "purchasedAt" DATE,
    "valueCents" INTEGER,
    "condition" "EquipmentCondition" NOT NULL DEFAULT 'GOOD',
    "notes" TEXT,
    "controlEveryMonths" INTEGER,
    "nextControlAt" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentAssignment" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "truckId" TEXT,
    "trailerId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "note" TEXT,
    "assignedById" TEXT,

    CONSTRAINT "EquipmentAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentControl" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "performedAt" DATE NOT NULL,
    "nextControlAt" DATE,
    "note" TEXT,
    "fileId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentControl_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Equipment_category_idx" ON "Equipment"("category");

-- CreateIndex
CREATE INDEX "Equipment_nextControlAt_idx" ON "Equipment"("nextControlAt");

-- CreateIndex
CREATE INDEX "EquipmentAssignment_equipmentId_startedAt_idx" ON "EquipmentAssignment"("equipmentId", "startedAt");

-- CreateIndex
CREATE INDEX "EquipmentAssignment_truckId_idx" ON "EquipmentAssignment"("truckId");

-- CreateIndex
CREATE INDEX "EquipmentAssignment_trailerId_idx" ON "EquipmentAssignment"("trailerId");

-- CreateIndex
CREATE UNIQUE INDEX "EquipmentControl_fileId_key" ON "EquipmentControl"("fileId");

-- CreateIndex
CREATE INDEX "EquipmentControl_equipmentId_performedAt_idx" ON "EquipmentControl"("equipmentId", "performedAt");

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_truckId_fkey" FOREIGN KEY ("truckId") REFERENCES "Truck"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_trailerId_fkey" FOREIGN KEY ("trailerId") REFERENCES "Trailer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentControl" ADD CONSTRAINT "EquipmentControl_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentControl" ADD CONSTRAINT "EquipmentControl_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "FileAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentControl" ADD CONSTRAINT "EquipmentControl_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Une affectation vise un camion OU une remorque, jamais les deux ni aucun
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_one_vehicle" CHECK (("truckId" IS NULL) <> ("trailerId" IS NULL));

-- Un matériel n'est affecté qu'à un seul véhicule à la fois
CREATE UNIQUE INDEX "EquipmentAssignment_one_open_per_equipment" ON "EquipmentAssignment" ("equipmentId") WHERE ("endedAt" IS NULL);

-- Valeur et périodicité positives
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_valueCents_check" CHECK ("valueCents" IS NULL OR "valueCents" >= 0);
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_controlEveryMonths_check" CHECK ("controlEveryMonths" IS NULL OR "controlEveryMonths" BETWEEN 1 AND 120);
