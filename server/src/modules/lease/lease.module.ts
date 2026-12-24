import { Module } from '@nestjs/common';
import { FleetModule } from '../fleet/fleet.module';
import { LeaseController } from './lease.controller';
import { LeaseService } from './lease.service';

@Module({ imports: [FleetModule], controllers: [LeaseController], providers: [LeaseService] })
export class LeaseModule {}
