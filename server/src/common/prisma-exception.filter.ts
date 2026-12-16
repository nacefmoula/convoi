import { ArgumentsHost, Catch, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

/** Traduit les erreurs de base de données les plus courantes en réponses HTTP claires. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const known: Record<string, HttpException> = {
      P2002: new ConflictException('Cette valeur existe déjà'),
      P2003: new ConflictException('Opération impossible : élément lié'),
      P2025: new NotFoundException('Élément introuvable'),
      P2034: new ConflictException('Une autre modification a eu lieu en même temps : réessayez'),
    };
    super.catch(known[error.code] ?? error, host);
  }
}
