import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendDocumentDto {
  /** Par défaut : l'adresse e-mail du client. */
  @IsOptional() @IsEmail()
  to?: string;

  /** Texte de l'e-mail ; un message standard est utilisé par défaut. */
  @IsOptional() @IsString() @MaxLength(3000)
  message?: string;
}
