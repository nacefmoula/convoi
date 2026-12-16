import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsISO8601,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class PositionDto {
  @IsNumber() @IsLatitude()
  latitude: number;

  @IsNumber() @IsLongitude()
  longitude: number;

  @IsOptional() @IsNumber() @Min(0) @Max(300)
  speedKmh?: number;

  @IsOptional() @IsNumber() @Min(0) @Max(360)
  heading?: number;

  @IsOptional() @IsNumber() @Min(0) @Max(10_000)
  accuracyM?: number;

  /** Heure de la mesure, avec fuseau. @example 2026-12-16T08:12:00Z */
  @IsISO8601({ strict: true })
  recordedAt: string;
}

export class PositionBatchDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PositionDto)
  positions: PositionDto[];
}
