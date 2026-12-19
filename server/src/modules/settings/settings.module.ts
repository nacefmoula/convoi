import { Global, Module } from '@nestjs/common';
import { ParametresController } from './parametres.controller';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Global()
@Module({ controllers: [SettingsController, ParametresController], providers: [SettingsService], exports: [SettingsService] })
export class SettingsModule {}
