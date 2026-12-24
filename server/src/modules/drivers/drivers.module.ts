import { Module } from '@nestjs/common';
import { DutyModule } from '../duty/duty.module';
import { UsersModule } from '../users/users.module';
import { DriverNotesController } from './driver-notes.controller';
import { DriverNotesService } from './driver-notes.service';
import { DriversController, MyProfileController } from './drivers.controller';
import { DriversService } from './drivers.service';

@Module({
  imports: [UsersModule, DutyModule],
  controllers: [DriversController, MyProfileController, DriverNotesController],
  providers: [DriversService, DriverNotesService],
})
export class DriversModule {}
