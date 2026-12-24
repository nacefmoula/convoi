import { Module } from '@nestjs/common';
import { TrailersController } from './trailers.controller';
import { TrucksController } from './trucks.controller';
import { VehicleDocumentsController } from './vehicle-documents.controller';
import { VehicleDocumentsService } from './vehicle-documents.service';
import { VehiclesService } from './vehicles.service';

@Module({
  controllers: [TrucksController, TrailersController, VehicleDocumentsController],
  providers: [VehiclesService, VehicleDocumentsService],
  exports: [VehicleDocumentsService],
})
export class FleetModule {}
