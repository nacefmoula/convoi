import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsNumber, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ReminderLevel } from '../../common/reminders';

export interface ReminderSettings {
  /** Envoi automatique des niveaux 1 à 3 (jamais la mise en demeure). Désactivé par défaut : le bureau valide chaque envoi. */
  automatic: boolean;
  /** Taux annuel des pénalités de retard, en %. À valider avec l'expert-comptable. */
  penaltyRate: number;
  levels: ReminderLevel[];
}

const SIGNATURE = '\n\nCordialement,\nConvoi';

/** Taux : BCE au 1er juillet 2026 (2,40 %) + 10 points (Code de commerce, L441-10 II). */
export const REMINDER_DEFAULTS: ReminderSettings = {
  automatic: false,
  penaltyRate: 12.4,
  levels: [
    {
      level: 1,
      days: 3,
      name: 'Rappel',
      subject: 'Rappel : facture {numero} échue le {echeance}',
      body: 'Bonjour,\n\nSauf erreur de notre part, la facture {numero} du {date}, échue le {echeance}, n’est pas encore réglée. Il reste {montant} à payer.\n\nVous la trouverez en pièce jointe. Si le paiement est déjà parti, ne tenez pas compte de ce message.' + SIGNATURE,
    },
    {
      level: 2,
      days: 10,
      name: 'Relance',
      subject: 'Relance : facture {numero} impayée',
      body: 'Bonjour,\n\nNous n’avons pas reçu le paiement de la facture {numero} du {date}, échue depuis {retard}. Il reste {montant} à payer.\n\nMerci de procéder au règlement, ou de nous indiquer la date prévue. La facture est en pièce jointe.' + SIGNATURE,
    },
    {
      level: 3,
      days: 20,
      name: 'Relance ferme',
      subject: 'Dernière relance avant mise en demeure : facture {numero}',
      body: 'Bonjour,\n\nMalgré nos messages précédents, la facture {numero} du {date} reste impayée : {montant} sont dus depuis {retard}.\n\nNous vous demandons de régler cette somme sous 8 jours. Sans règlement ni réponse de votre part, nous vous adresserons une mise en demeure.' + SIGNATURE,
    },
    {
      level: 4,
      days: 30,
      name: 'Mise en demeure',
      subject: 'Mise en demeure de payer la facture {numero}',
      body: 'Madame, Monsieur,\n\nMalgré nos relances, la facture {numero} du {date}, échue le {echeance}, reste impayée à ce jour. La somme de {montant} est due depuis {retard}.\n\nPar la présente, nous vous mettons en demeure de régler cette somme dans un délai de 8 jours à compter de la réception de ce courrier.\n\nÀ défaut, nous nous réservons le droit d’engager toute procédure utile pour en obtenir le paiement.\n\nNous vous prions d’agréer, Madame, Monsieur, nos salutations distinguées.',
    },
  ],
};

export const REMINDER_VARIABLES: Record<string, string> = {
  client: 'Nom du client',
  numero: 'Numéro de la facture',
  date: 'Date de la facture',
  echeance: 'Date d’échéance',
  retard: '« 12 jours »',
  montant: 'Reste dû, avoirs et règlements déduits',
  total: 'Total TTC de la facture',
};

export class ReminderLevelDto {
  @IsInt() @Min(1) @Max(4)
  level: number;

  /** Jours de retard après l'échéance. */
  @IsInt() @Min(1) @Max(365)
  days: number;

  @IsString() @IsNotEmpty() @MaxLength(200)
  subject: string;

  @IsString() @IsNotEmpty() @MaxLength(3000)
  body: string;
}

export class ReminderSettingsDto {
  @IsBoolean()
  automatic: boolean;

  /** @example 12.4 */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(30)
  penaltyRate: number;

  @IsArray() @ArrayMinSize(4) @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => ReminderLevelDto)
  levels: ReminderLevelDto[];
}

/** Quatre niveaux dans l'ordre, délais croissants, variables connues, reste dû toujours annoncé. */
export function checkReminders(dto: ReminderSettingsDto): ReminderSettings {
  const levels = [...dto.levels].sort((a, b) => a.level - b.level);
  if (levels.some((l, i) => l.level !== i + 1)) throw new BadRequestException('Les quatre niveaux de relance sont attendus, une fois chacun');
  if (levels.some((l, i) => i > 0 && l.days <= levels[i - 1].days)) throw new BadRequestException('Chaque niveau doit partir plus tard que le précédent');
  return {
    automatic: dto.automatic,
    penaltyRate: dto.penaltyRate,
    levels: levels.map((l, i) => {
      const { name } = REMINDER_DEFAULTS.levels[i];
      const text = { subject: l.subject.replace(/\s+/g, ' ').trim(), body: l.body.replace(/\r\n/g, '\n').trim() };
      const used = [...`${text.subject} ${text.body}`.matchAll(/\{([^{}\s]*)\}/g)].map((m) => m[1]);
      const unknown = [...new Set(used)].filter((v) => !(v in REMINDER_VARIABLES));
      if (unknown.length) {
        throw new BadRequestException(`${name} : variable inconnue ${unknown.map((v) => `{${v}}`).join(', ')}. Variables possibles : ${Object.keys(REMINDER_VARIABLES).map((v) => `{${v}}`).join(', ')}`);
      }
      if (!text.body.includes('{montant}')) throw new BadRequestException(`${name} : gardez {montant} dans le texte, pour réclamer le reste dû exact`);
      return { level: l.level, days: l.days, name, ...text };
    }),
  };
}
