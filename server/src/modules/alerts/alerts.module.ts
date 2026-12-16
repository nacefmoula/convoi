import { Global, Module } from '@nestjs/common';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';
import { SosController } from './sos.controller';
import { SosService } from './sos.service';

@Global()
@Module({ controllers: [AlertsController, SosController], providers: [AlertsService, SosService], exports: [AlertsService] })
export class AlertsModule {}
