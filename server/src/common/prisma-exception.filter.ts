import { ArgumentsHost, Catch, ConflictException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

/** Valeur en double : dire laquelle, pour que la personne sache quoi corriger. */
const DUPLICATES: Record<string, string> = {
  email: 'Cette adresse e-mail est déjà utilisée',
  plate: 'Cette immatriculation est déjà enregistrée',
  vin: 'Ce numéro VIN est déjà enregistré',
  code: 'Ce code est déjà utilisé',
  siret: 'Ce SIRET est déjà enregistré',
  employeeNo: 'Ce matricule est déjà utilisé',
  number: 'Ce numéro est déjà utilisé',
};
function duplicate(error: Prisma.PrismaClientKnownRequestError) {
  const target = error.meta?.target;
  const field = Array.isArray(target) && target.length === 1 ? String(target[0]) : '';
  return DUPLICATES[field] ?? 'Cette valeur existe déjà';
}

const BUSY = 'Le serveur est très occupé : réessayez dans un instant';

/** Traduit les erreurs de base de données les plus courantes en réponses HTTP claires. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const known: Record<string, HttpException> = {
      P2002: new ConflictException(duplicate(error)),
      P2003: new ConflictException('Opération impossible : élément lié'),
      P2025: new NotFoundException('Élément introuvable'),
      P2024: new ServiceUnavailableException(BUSY),
      P2028: new ServiceUnavailableException(BUSY),
      P2034: new ConflictException('Une autre modification a eu lieu en même temps : réessayez'),
    };
    super.catch(known[error.code] ?? error, host);
  }
}
