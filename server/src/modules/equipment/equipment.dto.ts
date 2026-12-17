import { EquipmentCategory, EquipmentCondition } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PartialType } from '@nestjs/swagger';
import { PaginationDto } from '../../common/pagination.dto';
import { EmptyAsNull, IsDay, Optional } from '../../common/validation';
import { WithFileDto } from '../files/upload';

const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
/** Texte facultatif : vide = effacé. */
const TextOrNull = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value));

export class CreateEquipmentDto {
  @IsEnum(EquipmentCategory)
  category: EquipmentCategory;

  /** Désignation, ex. « Extincteur 6 kg ABC ». */
  @Trim() @IsString() @IsNotEmpty() @MaxLength(120)
  name: string;

  @TextOrNull() @IsOptional() @IsString() @MaxLength(60)
  serialNumber?: string | null;

  @IsOptional() @IsDay()
  purchasedAt?: string | null;

  /** Valeur d'achat en centimes. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000)
  valueCents?: number | null;

  @Optional() @IsEnum(EquipmentCondition)
  condition?: EquipmentCondition;

  @TextOrNull() @IsOptional() @IsString() @MaxLength(500)
  notes?: string | null;

  /** Périodicité du contrôle en mois (extincteur : 12). */
  @IsOptional() @IsInt() @Min(1) @Max(120)
  controlEveryMonths?: number | null;

  /** Prochain contrôle (point de départ des alertes). */
  @IsOptional() @IsDay()
  nextControlAt?: string | null;
}

// skipNullProperties: false => un champ obligatoire ne peut pas être mis à null ; les champs facultatifs, eux, s'effacent avec null
export class UpdateEquipmentDto extends PartialType(CreateEquipmentDto, { skipNullProperties: false }) {}

export class ListEquipmentDto extends PaginationDto {
  @IsOptional() @IsEnum(EquipmentCategory)
  category?: EquipmentCategory;

  @Optional() @IsEnum(EquipmentCondition)
  condition?: EquipmentCondition;

  /** `control`: contrôle échu ou à moins de 30 jours ; `unassigned`: sans véhicule ; `assigned`: sur un véhicule. */
  @IsOptional() @IsIn(['control', 'overdue', 'unassigned', 'assigned'])
  view?: 'control' | 'overdue' | 'unassigned' | 'assigned';

  @IsOptional() @IsUUID()
  truckId?: string;

  @IsOptional() @IsUUID()
  trailerId?: string;

  @Trim() @IsOptional() @IsString() @MaxLength(60)
  q?: string;
}

export class AssignEquipmentDto {
  @IsOptional() @IsUUID()
  truckId?: string;

  @IsOptional() @IsUUID()
  trailerId?: string;

  @TextOrNull() @IsOptional() @IsString() @MaxLength(300)
  note?: string | null;
}

export class UnassignEquipmentDto {
  @TextOrNull() @IsOptional() @IsString() @MaxLength(300)
  note?: string | null;
}

/** Un contrôle réalisé (formulaire avec le document joint, facultatif). */
export class CreateControlDto extends WithFileDto {
  @IsDay()
  performedAt: string;

  /** Prochain contrôle ; vide : calculé avec la périodicité du matériel, sinon aucun. */
  @EmptyAsNull() @IsOptional() @IsDay()
  nextControlAt?: string | null;

  @TextOrNull() @IsOptional() @IsString() @MaxLength(300)
  note?: string | null;
}
