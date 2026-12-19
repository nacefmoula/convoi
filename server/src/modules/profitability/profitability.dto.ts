import { IsIn, IsOptional, Matches } from 'class-validator';
import { PeriodKind } from './period';

export class ProfitabilityQueryDto {
  /** Jour, semaine (lundi au dimanche), mois ou année ; le mois par défaut. */
  @IsOptional() @IsIn(['day', 'week', 'month', 'year'])
  period: PeriodKind = 'month';

  /** Un jour de la période voulue (AAAA-MM-JJ) ; aujourd'hui par défaut. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date : AAAA-MM-JJ attendu' })
  date?: string;
}

/** Tendance : les six dernières semaines par défaut, jusqu'à la semaine qui contient `date` (au plus aujourd'hui). */
export class TrendQueryDto {
  @IsOptional() @IsIn(['day', 'week', 'month', 'year'])
  period?: PeriodKind;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date : AAAA-MM-JJ attendu' })
  date?: string;
}
