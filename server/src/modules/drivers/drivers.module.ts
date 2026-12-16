import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { DriversController, MyProfileController } from './drivers.controller';
import { DriversService } from './drivers.service';

@Module({
  imports: [UsersModule],
  controllers: [DriversController, MyProfileController],
  providers: [DriversService],
})
export class DriversModule {}
