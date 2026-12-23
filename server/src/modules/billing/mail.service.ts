import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import type { Logger as MailLogger } from 'nodemailer/lib/shared';
import { isProduction } from '../../common/env';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  attachment: { filename: string; content: Buffer };
}

/**
 * Le message a été remis en entier au serveur d'e-mails, mais sa réponse s'est perdue : il est peut-être parti.
 * À ne jamais traiter comme un échec : le renvoyer seul ferait un doublon chez le client.
 */
export class MailUnconfirmed extends ServiceUnavailableException {
  constructor() {
    super({
      statusCode: 503,
      code: 'MAIL_UNCONFIRMED',
      message: "L'e-mail est peut-être parti : le service d'envoi l'a reçu, mais sa réponse s'est perdue. Vérifiez auprès du destinataire avant de le renvoyer.",
    });
  }
}

const silent = () => {};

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
    // Seul repère fiable de l'étape atteinte : nodemailer note « message » quand tout le contenu est parti vers le serveur
    let handedOver = false;
    const logger: MailLogger = {
      trace: silent, debug: silent, warn: silent, error: silent, fatal: silent,
      info: (entry: unknown) => { if ((entry as { tnx?: string } | null)?.tnx === 'message') handedOver = true; },
    };
    const transport = createTransport({
      host: this.config.get<string>('SMTP_HOST', '127.0.0.1'),
      port,
      secure: port === 465,
      requireTLS: isProduction() && port !== 465,
      auth: user ? { user, pass: this.config.get<string>('SMTP_PASSWORD', '') } : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      logger,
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
      // Une réponse du serveur est un refus certain ; sans réponse après l'envoi du contenu, on ne sait pas
      if (handedOver && !responseCode) throw new MailUnconfirmed();
      throw new ServiceUnavailableException(
        responseCode && responseCode >= 500 && code === 'EENVELOPE'
          ? "L'e-mail n'est pas parti : l'adresse du destinataire est refusée. Vérifiez-la."
          : "L'e-mail n'est pas parti : le service d'envoi ne répond pas. Réessayez plus tard ou prévenez votre administrateur.",
      );
    }
  }
}
