import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { PaginationDto } from '../../common/pagination.dto';

const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CreateMessageDto {
  /** true : tous les conducteurs actifs, à cet instant. Sinon `driverIds`. */
  @IsOptional() @IsBoolean()
  all?: boolean;

  @ValidateIf((dto: CreateMessageDto) => !dto.all) @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(500) @IsUUID(undefined, { each: true })
  driverIds?: string[];

  @IsOptional() @Trim() @IsString() @MaxLength(100)
  subject?: string;

  @Trim() @IsString() @IsNotEmpty() @MaxLength(2000)
  body: string;
}

export class ListMessagesDto extends PaginationDto {
  @IsOptional() @IsUUID()
  driverId?: string;
}
