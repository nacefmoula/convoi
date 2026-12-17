import { RatingCriterion } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class ScoreDto {
  @IsEnum(RatingCriterion)
  criterion: RatingCriterion;

  /** Note sur 10, au dixième près. */
  @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(10)
  score: number;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value)) @IsOptional() @IsString() @MaxLength(300)
  comment?: string | null;
}

/** Une note complète : les six critères, chacun une seule fois (vérifié par le service). */
export class SaveRatingDto {
  @IsArray() @ArrayMinSize(6) @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => ScoreDto)
  scores: ScoreDto[];
}

export class HistoryDto {
  /** Nombre de mois affichés, jusqu'au mois courant (12 par défaut). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(36)
  months: number = 12;
}
