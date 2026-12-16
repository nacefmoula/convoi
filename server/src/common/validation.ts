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

/** Formulaires et adresses n'envoient que du texte : « true » ou « false ». */
export const ToBoolean = () => Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value));

/** Dans un formulaire multipart, un champ vide signifie « effacer ». */
export const EmptyAsNull = () => Transform(({ value }) => (value === '' ? null : value));
