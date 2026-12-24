import { ArgumentMetadata, BadRequestException, Injectable, ValidationPipe } from '@nestjs/common';

/** PostgreSQL refuse le caractère nul dans un texte : sans ce contrôle, il donnerait une erreur interne (500). */
function hasNullCharacter(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\0');
  if (Array.isArray(value)) return value.some(hasNullCharacter);
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) return Object.entries(value).some(([key, v]) => key.includes('\0') || hasNullCharacter(v));
  return false;
}

/** Validation de toutes les entrées : champs inconnus refusés, textes nettoyés de tout caractère nul. */
@Injectable()
export class StrictValidationPipe extends ValidationPipe {
  constructor() {
    super({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  }

  override async transform(value: unknown, metadata: ArgumentMetadata) {
    if (metadata.type !== 'custom' && hasNullCharacter(value)) throw new BadRequestException('Texte invalide : il contient un caractère interdit');
    return super.transform(value, metadata) as Promise<unknown>;
  }
}
