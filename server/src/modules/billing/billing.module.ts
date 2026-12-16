import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service';

/** Ce que partagent les devis et les factures. */
@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class BillingModule {}
