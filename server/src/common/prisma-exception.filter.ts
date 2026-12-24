import { ArgumentsHost, BadRequestException, Catch, ConflictException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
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

const COLLISION = 'Une autre modification a eu lieu en même temps : réessayez';
const DEADLOCK = '40P01'; // code de PostgreSQL, quand il passe par une requête écrite à la main (`lockRows`)
const BUSY = 'Le serveur est très occupé : réessayez dans un instant';

const TOO_BIG = 'Nombre trop grand : vérifiez la valeur saisie';

/** Traduit les erreurs de base de données les plus courantes en réponses HTTP claires. */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientUnknownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientUnknownRequestError, host: ArgumentsHost) {
    // Filet : un entier que sa colonne ne peut pas contenir. Prisma ne lui donne pas de code
    if (error instanceof Prisma.PrismaClientUnknownRequestError) {
      return super.catch(/Unable to fit integer value/.test(error.message) ? new BadRequestException(TOO_BIG) : error, host);
    }
    const known: Record<string, HttpException> = {
      P2002: new ConflictException(duplicate(error)),
      P2003: new ConflictException('Opération impossible : élément lié'),
      P2025: new NotFoundException('Élément introuvable'),
      P2024: new ServiceUnavailableException(BUSY),
      P2028: new ServiceUnavailableException(BUSY),
      // Rien n'a été écrit : 503 et non 409, pour que le téléphone renvoie seul ses gestes au lieu de les croire refusés
      P2034: new ServiceUnavailableException(COLLISION),
      ...(error.meta?.code === DEADLOCK ? { P2010: new ServiceUnavailableException(COLLISION) } : {}),
    };
    super.catch(known[error.code] ?? error, host);
  }
}
