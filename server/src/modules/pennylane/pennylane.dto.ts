import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsUUID } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { Optional } from '../../common/validation';

export const VIEWS = ['TODO', 'QUEUE', 'ERROR', 'SENT'] as const;

export class ListPennylaneDto extends PaginationDto {
  /** À envoyer, dans la file, en erreur, envoyés. */
  @Optional() @IsIn(VIEWS)
  view?: (typeof VIEWS)[number];
}

export class SendToPennylaneDto {
  /** Factures et avoirs émis. */
  @Optional() @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true })
  invoiceIds?: string[];

  @Optional() @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true })
  chargeIds?: string[];

  /** Tout ce qui est « à envoyer ». */
  @Optional() @IsBoolean()
  all?: boolean;
}
