import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  attachment: { filename: string; content: Buffer };
}

/** Envoi vers Mailpit (local) : aucun e-mail ne part réellement, voir validateEnv. */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  async send({ attachment, ...mail }: Mail) {
    const transport = createTransport({
      host: this.config.get<string>('SMTP_HOST', '127.0.0.1'),
      port: Number(this.config.get('SMTP_PORT', 1025)),
      connectionTimeout: 5000,
    });
    try {
      await transport.sendMail({
        ...mail,
        from: this.config.get<string>('MAIL_FROM', 'Convoi <facturation@convoi.example>'),
        attachments: [{ ...attachment, contentType: 'application/pdf' }],
      });
    } catch (error) {
      this.logger.error(`E-mail non envoyé : ${error}`);
      throw new ServiceUnavailableException("L'e-mail n'a pas pu être envoyé (Mailpit est-il démarré ?)");
    }
  }
}
