-- AlterEnum
ALTER TYPE "AlertType" ADD VALUE 'MILEAGE';

-- AlterTable
ALTER TABLE "Alert" ADD COLUMN     "truckId" TEXT;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_truckId_fkey" FOREIGN KEY ("truckId") REFERENCES "Truck"("id") ON DELETE SET NULL ON UPDATE CASCADE;
