import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** Ligne de devis ou de facture. */
export class LineDto {
  @IsString() @IsNotEmpty() @MaxLength(300)
  designation: string;

  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999_999)
  quantity: number;

  /** @example h */
  @IsOptional() @IsString() @MaxLength(20)
  unit?: string | null;

  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999)
  unitPriceHt: number;

  /** Taux de TVA en vigueur en France, en %. */
  @IsIn([0, 2.1, 5.5, 10, 20])
  vatRate: number;

  /** Mètres de plancher (MPL), imprimés sous la désignation. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(99.99)
  loadingMeters?: number | null;
}
