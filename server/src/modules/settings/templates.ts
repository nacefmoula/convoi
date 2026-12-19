import { BadRequestException } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Modèles de documents (version minimale) : pied de page des factures et des devis, message d'envoi de la facture.
 * Un texte peut contenir des variables entre accolades, remplacées à la production du document.
 */
export const TEMPLATE_DEFAULTS = {
  /** Mentions de règlement imprimées sous les totaux d'une facture (une ligne = un paragraphe). */
  invoiceFooter:
    'Règlement par virement{echeance} - IBAN : {iban} - BIC : {bic}\n' +
    'Pénalités de retard : {penalites}\n' +
    'Indemnité forfaitaire pour frais de recouvrement : {recouvrement}\n' +
    'Escompte pour paiement anticipé : {escompte}',
  /** Texte libre sous les totaux d'un devis (vide : rien n'est ajouté). */
  quoteFooter: '',
  /** Message de l'e-mail qui accompagne une facture ou un avoir. */
  invoiceEmail: 'Bonjour,\n\nVeuillez trouver ci-joint {document} {numero}.\n\nCordialement,\nConvoi',
};
export type Templates = Record<keyof typeof TEMPLATE_DEFAULTS, string>;

/** Variables acceptées, par modèle (ce que le texte peut contenir entre accolades). */
export const TEMPLATE_VARIABLES: Record<keyof Templates, Record<string, string>> = {
  invoiceFooter: {
    echeance: "« au plus tard le JJ/MM/AAAA » (vide sans échéance)",
    iban: 'IBAN de la société',
    bic: 'BIC de la société',
    penalites: 'Pénalités de retard (bloc Société)',
    recouvrement: 'Indemnité de recouvrement (bloc Société)',
    escompte: 'Escompte (bloc Société)',
  },
  quoteFooter: { iban: 'IBAN de la société', bic: 'BIC de la société', penalites: 'Pénalités de retard (bloc Société)', recouvrement: 'Indemnité de recouvrement (bloc Société)', escompte: 'Escompte (bloc Société)' },
  invoiceEmail: { document: '« la facture » ou « l’avoir »', numero: 'Numéro du document', client: 'Nom du client' },
};

/** Remplace chaque {variable} connue ; les autres sont laissées telles quelles. */
export function fillTemplate(text: string, values: Record<string, string>): string {
  return text.replace(/\{([a-z]+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/** Variables inconnues d'un texte (faute de frappe : « {ibna} »). */
export function unknownVariables(key: keyof Templates, text: string): string[] {
  const known = TEMPLATE_VARIABLES[key];
  return [...new Set([...text.matchAll(/\{([^{}\s]*)\}/g)].map((m) => m[1]))].filter((name) => !(name in known));
}

/** Mentions que la loi impose sur une facture : le pied de page ne peut pas les faire disparaître. */
const REQUIRED_MENTIONS: [label: string, pattern: RegExp][] = [
  ['pénalités de retard', /\{penalites\}|p[ée]nalit/i],
  ['indemnité forfaitaire de recouvrement', /\{recouvrement\}|recouvrement/i],
  ['conditions d’escompte', /\{escompte\}|escompte/i],
];

/** Refuse un modèle incohérent ; renvoie le texte nettoyé. */
export function checkTemplate(key: keyof Templates, text: string): string {
  const value = text.replace(/\r\n/g, '\n').trim();
  const unknown = unknownVariables(key, value);
  if (unknown.length) {
    throw new BadRequestException(`Variable inconnue : ${unknown.map((u) => `{${u}}`).join(', ')}. Variables possibles : ${Object.keys(TEMPLATE_VARIABLES[key]).map((n) => `{${n}}`).join(', ')}`);
  }
  if (key === 'invoiceFooter') {
    const missing = REQUIRED_MENTIONS.filter(([, pattern]) => !pattern.test(value)).map(([label]) => label);
    if (missing.length) throw new BadRequestException(`Mention obligatoire absente du pied de page des factures : ${missing.join(', ')}`);
  }
  if (key === 'invoiceEmail' && !value) throw new BadRequestException('Le message d’envoi ne peut pas être vide');
  return value;
}

/** Seuls les champs envoyés changent ; `null` ou vide (sauf le devis) revient à la valeur par défaut. */
export class UpdateTemplatesDto implements Partial<Record<keyof Templates, string | null>> {
  @IsOptional() @IsString() @MaxLength(2000)
  invoiceFooter?: string | null;

  @IsOptional() @IsString() @MaxLength(2000)
  quoteFooter?: string | null;

  @IsOptional() @IsString() @MaxLength(3000)
  invoiceEmail?: string | null;
}
