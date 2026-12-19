import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { HistoryDto, SaveRatingDto } from './ratings.dto';
import { RatingsService } from './ratings.service';

/**
 * Notation mensuelle : RH et administrateur seulement. Le conducteur n'a aucune route ici, et aucune autre réponse de l'API
 * ne contient de note (règle 7 du projet).
 */
@ApiTags('ratings')
@ApiBearerAuth()
@Roles(Role.RH)
@Controller('ratings')
export class RatingsController {
  constructor(private readonly ratings: RatingsService) {}

  /** Coefficients en vigueur (modifiés par l'administrateur dans les Paramètres). */
  @Get('coefficients')
  coefficients() {
    return this.ratings.coefficients();
  }

  /** Tous les conducteurs pour un mois (AAAA-MM) : leur note, ou « à noter ». */
  @Get('month/:month')
  month(@Param('month') month: string) {
    return this.ratings.month(month);
  }

  /** Historique d'un conducteur : les N derniers mois, avec le détail des critères. */
  @Get('drivers/:driverId')
  history(@Param('driverId', ParseUUIDPipe) driverId: string, @Query() query: HistoryDto) {
    return this.ratings.history(driverId, query.months);
  }

  /** Saisit ou corrige la note d'un mois (les six critères). */
  @Put('drivers/:driverId/:month')
  @HttpCode(200)
  save(@Param('driverId', ParseUUIDPipe) driverId: string, @Param('month') month: string, @Body() dto: SaveRatingDto, @CurrentUser() actor: AuthUser) {
    return this.ratings.save(driverId, month, dto, actor);
  }

  /** Recalcule une note avec les coefficients actuels (action explicite, tracée dans le journal). */
  @Post('drivers/:driverId/:month/recalculate')
  @HttpCode(200)
  recalculate(@Param('driverId', ParseUUIDPipe) driverId: string, @Param('month') month: string, @CurrentUser() actor: AuthUser) {
    return this.ratings.recalculate(driverId, month, actor);
  }

  /** Efface une note saisie par erreur (écrit dans le journal d'audit). */
  @Delete('drivers/:driverId/:month')
  @HttpCode(200)
  remove(@Param('driverId', ParseUUIDPipe) driverId: string, @Param('month') month: string, @CurrentUser() actor: AuthUser) {
    return this.ratings.remove(driverId, month, actor);
  }
}
