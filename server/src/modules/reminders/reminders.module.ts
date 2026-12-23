import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module';
import { ReminderSettingsController, RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';

@Module({ imports: [InvoicesModule], controllers: [RemindersController, ReminderSettingsController], providers: [RemindersService] })
export class RemindersModule {}
