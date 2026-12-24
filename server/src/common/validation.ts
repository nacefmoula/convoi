import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsDateString, Matches, ValidateIf } from 'class-validator';

/** Date sans heure, au format AAAA-MM-JJ. */
export function IsDay() {
  const message = '$property doit être une date au format AAAA-MM-JJ';
  return applyDecorators(
    Matches(/^\d{4}-\d{2}-\d{2}$/, { message }),
    IsDateString({ strict: true }, { message }),
  );
}

/** Champ facultatif mais non effaçable : `null` est refusé (contrairement à @IsOptional). */
export const Optional = () => ValidateIf((_object, value) => value !== undefined);

/** Transforme un texte reçu ; toute autre valeur passe telle quelle, et c'est la règle suivante du champ qui la refuse. */
export const FromText = (change: (text: string) => unknown) => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? change(value) : value));

/** Formulaires et adresses n'envoient que du texte : « true » ou « false ». */
export const ToBoolean = () => FromText((text) => (text === 'true' ? true : text === 'false' ? false : text));

/** Sans les espaces du début et de la fin. */
export const Trim = () => FromText((text) => text.trim());
/** Idem, et un champ laissé vide est effacé. */
export const TrimOrNull = () => FromText((text) => text.trim() || null);

/** Dans un formulaire multipart, un champ vide signifie « effacer ». */
export const EmptyAsNull = () => FromText((text) => (text === '' ? null : text));
