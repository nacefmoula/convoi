import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { isProduction } from '../../common/env';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  attachment: { filename: string; content: Buffer };
}

/**
 * Envoi des e-mails. Développement et démonstration : Mailpit en local, rien ne part réellement (voir validateEnv).
 * Production : serveur SMTP réel, toujours chiffré (port 465, ou STARTTLS obligatoire sur les autres) ; sans chiffrement, l'envoi est refusé.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  async send({ attachment, ...mail }: Mail) {
    const port = Number(this.config.get('SMTP_PORT', 1025));
    const user = this.config.get<string>('SMTP_USER');
    const transport = createTransport({
      host: this.config.get<string>('SMTP_HOST', '127.0.0.1'),
      port,
      secure: port === 465,
      requireTLS: isProduction() && port !== 465,
      auth: user ? { user, pass: this.config.get<string>('SMTP_PASSWORD', '') } : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
    try {
      await transport.sendMail({
        ...mail,
        from: this.config.get<string>('MAIL_FROM', 'Convoi <facturation@convoi.example>'),
        attachments: [{ ...attachment, contentType: 'application/pdf' }],
      });
    } catch (error) {
      // Code et réponse du serveur seulement : jamais l'adresse du client, le contenu ni le mot de passe
      const { code, responseCode } = error as { code?: string; responseCode?: number };
      this.logger.error(`E-mail non envoyé : ${code ?? 'erreur'}${responseCode ? ` (réponse ${responseCode})` : ''}`);
      throw new ServiceUnavailableException(
        responseCode && responseCode >= 500 && code === 'EENVELOPE'
          ? "L'e-mail n'est pas parti : l'adresse du destinataire est refusée. Vérifiez-la."
          : "L'e-mail n'est pas parti : le service d'envoi ne répond pas. Réessayez plus tard ou prévenez votre administrateur.",
      );
    }
  }
}
