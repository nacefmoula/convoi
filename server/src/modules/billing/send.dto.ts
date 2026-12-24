import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';
import { SeenAtDto } from '../../common/resend';

/** `seenAt` : version du brouillon affichée à l'écran (devis). */
export class SendDocumentDto extends SeenAtDto {
  /** Par défaut : l'adresse e-mail du client. */
  @IsOptional() @IsEmail()
  to?: string;

  /** Texte de l'e-mail ; un message standard est utilisé par défaut. */
  @IsOptional() @IsString() @MaxLength(3000)
  message?: string;
}
