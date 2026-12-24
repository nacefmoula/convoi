import { Transform } from 'class-transformer';
import { IsBIC, IsIBAN, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const TO_COMPLETE = 'À COMPLÉTER';

/** Identité et mentions légales de l'entreprise, tant que le SUPER_ADMIN ne les a pas modifiées. */
export const COMPANY_DEFAULTS = {
  name: 'CONVOI',
  legalForm: 'SASU',
  capital: TO_COMPLETE,
  address: '1 rue Exemple',
  postalCode: '69400',
  city: 'Villefranche-sur-Saône',
  website: 'www.convoi.example',
  siret: TO_COMPLETE,
  rcs: 'RCS Lyon 000 000 000',
  vatNumber: TO_COMPLETE,
  iban: TO_COMPLETE,
  bic: TO_COMPLETE,
  latePenalty: TO_COMPLETE,
  discountTerms: TO_COMPLETE,
  recoveryFee: '40 €', // montant fixé par la loi (Code de commerce, D441-5)
};
export type Company = Record<keyof typeof COMPANY_DEFAULTS, string>;

const FIELD_NAMES: Partial<Record<keyof Company, string>> = {
  capital: 'capital', siret: 'SIRET', vatNumber: 'numéro de TVA', iban: 'IBAN', bic: 'BIC', latePenalty: 'pénalités de retard', discountTerms: "conditions d'escompte",
};
/** Mentions encore inconnues : une facture émise garde son PDF pour toujours, elles doivent y être avant. */
export const missingCompanyFields = (company: Company) =>
  (Object.keys(company) as (keyof Company)[]).filter((key) => company[key] === TO_COMPLETE).map((key) => FIELD_NAMES[key] ?? key);

/** Un champ vide ou laissé à « À COMPLÉTER » revient à sa valeur par défaut. */
const clean = (value: unknown) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' || text === TO_COMPLETE ? null : text;
};
const Text = () => Transform(({ value }) => clean(value));
/** Identifiant : enregistré sans espaces. */
const Code = () =>
  Transform(({ value }) => {
    const text = clean(value);
    return typeof text === 'string' ? text.replace(/\s/g, '').toUpperCase() : text;
  });

/** Seuls les champs envoyés changent ; un champ vide revient à sa valeur par défaut. */
export class UpdateCompanyDto implements Partial<Record<keyof Company, string | null>> {
  /** Raison sociale. */
  @Text() @IsOptional() @IsString() @MaxLength(100)
  name?: string | null;

  /** @example SASU */
  @Text() @IsOptional() @IsString() @MaxLength(50)
  legalForm?: string | null;

  /** Capital social. @example 10 000 € */
  @Text() @IsOptional() @IsString() @MaxLength(50)
  capital?: string | null;

  @Text() @IsOptional() @IsString() @MaxLength(200)
  address?: string | null;

  @Text() @IsOptional() @IsString() @MaxLength(12)
  postalCode?: string | null;

  @Text() @IsOptional() @IsString() @MaxLength(100)
  city?: string | null;

  @Text() @IsOptional() @IsString() @MaxLength(100)
  website?: string | null;

  @Code() @IsOptional() @Matches(/^\d{14}$/, { message: 'Le SIRET contient 14 chiffres' })
  siret?: string | null;

  /** @example RCS Lyon 000 000 000 */
  @Text() @IsOptional() @IsString() @MaxLength(100)
  rcs?: string | null;

  @Code() @IsOptional() @Matches(/^[A-Z]{2}[A-Z0-9]{2,13}$/, { message: 'Numéro de TVA invalide' })
  vatNumber?: string | null;

  @Code() @IsOptional() @IsIBAN(undefined, { message: 'IBAN invalide' })
  iban?: string | null;

  @Code() @IsOptional() @IsBIC({ message: 'BIC invalide' })
  bic?: string | null;

  /** Taux et conditions des pénalités de retard. */
  @Text() @IsOptional() @IsString() @MaxLength(300)
  latePenalty?: string | null;

  /** Conditions d'escompte. */
  @Text() @IsOptional() @IsString() @MaxLength(300)
  discountTerms?: string | null;

  /** Indemnité forfaitaire pour frais de recouvrement. @example 40 € */
  @Text() @IsOptional() @IsString() @MaxLength(100)
  recoveryFee?: string | null;
}
