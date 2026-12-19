-- CreateEnum
CREATE TYPE "CostBase" AS ENUM ('TOTAL', 'PLAFONNEE_PMSS', 'TRANCHE_1', 'TRANCHE_2', 'TRANCHES_1_2');

-- CreateEnum
CREATE TYPE "CostTravelCode" AS ENUM ('REPAS', 'CASSE_CROUTE', 'DECOUCHER', 'GRAND_DEPLACEMENT');

-- CreateEnum
CREATE TYPE "CostHolding" AS ENUM ('LOA', 'LLD', 'ACHAT');

-- CreateEnum
CREATE TYPE "CostFuelMode" AS ENUM ('LIVE', 'MANUAL');

-- CreateEnum
CREATE TYPE "CostFuelSource" AS ENUM ('LIVE', 'MANUAL');

-- CreateEnum
CREATE TYPE "CostReturnMode" AS ENUM ('VIDE', 'CHARGE', 'TAUX_MOYEN');

-- CreateTable
CREATE TABLE "CostYearSettings" (
    "year" INTEGER NOT NULL,
    "workedDays" INTEGER NOT NULL DEFAULT 220,
    "annualHours" INTEGER NOT NULL DEFAULT 1607,
    "pmssMonthlyCents" INTEGER NOT NULL,
    "structureCostCents" INTEGER NOT NULL DEFAULT 0,
    "emptyKmRatePpm" INTEGER NOT NULL DEFAULT 150000,
    "marginAlertPpm" INTEGER NOT NULL DEFAULT 50000,
    "fuelMode" "CostFuelMode" NOT NULL DEFAULT 'LIVE',
    "fuelZone" TEXT NOT NULL DEFAULT '38,69',
    "manualFuelPriceTtcMc" INTEGER,
    "fuelVatRecoverable" BOOLEAN NOT NULL DEFAULT true,
    "fuelVatRatePpm" INTEGER NOT NULL DEFAULT 200000,
    "ticpeRefundCentsPerHl" INTEGER NOT NULL DEFAULT 0,
    "fuelCardDiscountPpm" INTEGER NOT NULL DEFAULT 0,
    "source" TEXT,
    "toVerify" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostYearSettings_pkey" PRIMARY KEY ("year")
);

-- CreateTable
CREATE TABLE "CostContribution" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "ratePpm" INTEGER NOT NULL,
    "base" "CostBase" NOT NULL DEFAULT 'TOTAL',
    "ceilingPmssMilli" INTEGER,
    "onlyAbovePmss" BOOLEAN NOT NULL DEFAULT false,
    "useDriverAtmpRate" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "source" TEXT,
    "toVerify" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostContribution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostTravelRate" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "code" "CostTravelCode" NOT NULL,
    "label" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "source" TEXT,
    "toVerify" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostTravelRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleCostSheet" (
    "id" TEXT NOT NULL,
    "truckId" TEXT,
    "trailerId" TEXT,
    "holding" "CostHolding" NOT NULL DEFAULT 'ACHAT',
    "monthlyRentCents" INTEGER NOT NULL DEFAULT 0,
    "rentMonths" INTEGER,
    "rentEndDate" DATE,
    "purchasePriceCents" INTEGER,
    "amortizationYears" INTEGER,
    "residualValueCents" INTEGER,
    "insuranceAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "taxesAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "parkingAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "consumptionDeciL" INTEGER,
    "annualKm" INTEGER,
    "tyreSetCents" INTEGER,
    "tyreLifeKm" INTEGER,
    "maintenanceAnnualCents" INTEGER,
    "maintenancePerKmMc" INTEGER,
    "note" TEXT,
    "toVerify" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VehicleCostSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriverCostSheet" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "baseMonthlyCents" INTEGER NOT NULL DEFAULT 0,
    "overtimeMonthlyCents" INTEGER NOT NULL DEFAULT 0,
    "seniorityBonusAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "thirteenthMonthAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "otherBonusesAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "benefitsAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "travelMeals" INTEGER NOT NULL DEFAULT 0,
    "travelSnacks" INTEGER NOT NULL DEFAULT 0,
    "travelNights" INTEGER NOT NULL DEFAULT 0,
    "travelGrandDeplacement" INTEGER NOT NULL DEFAULT 0,
    "travelDirectAnnualCents" INTEGER,
    "atmpRatePpm" INTEGER NOT NULL DEFAULT 0,
    "reductionsAnnualCents" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DriverCostSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelPrice" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "zone" TEXT NOT NULL,
    "priceTtcMc" INTEGER NOT NULL,
    "stationCount" INTEGER NOT NULL DEFAULT 0,
    "source" "CostFuelSource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FuelPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostCalculation" (
    "id" TEXT NOT NULL,
    "label" TEXT,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "returnMode" "CostReturnMode" NOT NULL,
    "truckId" TEXT,
    "trailerId" TEXT,
    "driverId" TEXT,
    "settingsYear" INTEGER NOT NULL,
    "fuelPriceTtcMc" INTEGER NOT NULL,
    "fuelPriceNetMc" INTEGER NOT NULL,
    "fuelPriceDay" DATE,
    "fuelPriceSource" "CostFuelSource",
    "totalCostCents" INTEGER NOT NULL,
    "priceCents" INTEGER,
    "marginCents" INTEGER,
    "input" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CostCalculation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CostContribution_year_code_key" ON "CostContribution"("year", "code");

-- CreateIndex
CREATE UNIQUE INDEX "CostTravelRate_year_code_key" ON "CostTravelRate"("year", "code");

-- CreateIndex
CREATE UNIQUE INDEX "VehicleCostSheet_truckId_key" ON "VehicleCostSheet"("truckId");

-- CreateIndex
CREATE UNIQUE INDEX "VehicleCostSheet_trailerId_key" ON "VehicleCostSheet"("trailerId");

-- CreateIndex
CREATE UNIQUE INDEX "DriverCostSheet_driverId_key" ON "DriverCostSheet"("driverId");

-- CreateIndex
CREATE INDEX "FuelPrice_zone_day_idx" ON "FuelPrice"("zone", "day");

-- CreateIndex
CREATE INDEX "CostCalculation_createdAt_idx" ON "CostCalculation"("createdAt");

-- AddForeignKey
ALTER TABLE "VehicleCostSheet" ADD CONSTRAINT "VehicleCostSheet_truckId_fkey" FOREIGN KEY ("truckId") REFERENCES "Truck"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleCostSheet" ADD CONSTRAINT "VehicleCostSheet_trailerId_fkey" FOREIGN KEY ("trailerId") REFERENCES "Trailer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriverCostSheet" ADD CONSTRAINT "DriverCostSheet_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Contraintes de cohérence (en plus de la validation de l'API)
-- Une fiche coûts concerne exactement un tracteur ou une remorque
ALTER TABLE "VehicleCostSheet" ADD CONSTRAINT "VehicleCostSheet_one_vehicle"
  CHECK (("truckId" IS NULL) <> ("trailerId" IS NULL));
ALTER TABLE "CostYearSettings" ADD CONSTRAINT "CostYearSettings_valid"
  CHECK ("workedDays" BETWEEN 1 AND 366 AND "annualHours" > 0 AND "pmssMonthlyCents" > 0
    AND "emptyKmRatePpm" BETWEEN 0 AND 999999 AND "marginAlertPpm" BETWEEN 0 AND 1000000
    AND "fuelCardDiscountPpm" BETWEEN 0 AND 1000000 AND "fuelVatRatePpm" BETWEEN 0 AND 1000000);
ALTER TABLE "CostContribution" ADD CONSTRAINT "CostContribution_rate_valid"
  CHECK ("ratePpm" BETWEEN 0 AND 1000000 AND ("ceilingPmssMilli" IS NULL OR "ceilingPmssMilli" > 0));
ALTER TABLE "CostTravelRate" ADD CONSTRAINT "CostTravelRate_amount_valid" CHECK ("amountCents" >= 0);
ALTER TABLE "DriverCostSheet" ADD CONSTRAINT "DriverCostSheet_amounts_valid"
  CHECK ("baseMonthlyCents" >= 0 AND "atmpRatePpm" BETWEEN 0 AND 1000000 AND "reductionsAnnualCents" >= 0);
ALTER TABLE "FuelPrice" ADD CONSTRAINT "FuelPrice_price_valid" CHECK ("priceTtcMc" > 0);
