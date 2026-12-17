import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { FcoPlanningService } from './fco-planning.service';
import { WarningsController } from './warnings.controller';
import { WarningsService } from './warnings.service';

@Module({
  imports: [MessagesModule],
  controllers: [AppointmentsController, WarningsController],
  providers: [AppointmentsService, WarningsService, FcoPlanningService],
})
export class HrModule {}
