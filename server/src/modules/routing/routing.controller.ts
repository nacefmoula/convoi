import { Body, Controller, HttpCode, Post, applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Trim } from '../../common/validation';
import { Roles } from '../../common/auth/decorators';
import { RoutingService } from './routing.service';

const Address = () =>
  applyDecorators(
    Trim(),
    IsString(),
    IsNotEmpty({ message: 'Adresse obligatoire' }),
    MaxLength(300),
  );

export class EstimateRouteDto {
  /** Adresse de départ (France) : « 12 rue des Entrepôts, 21000 Dijon » ou seulement une ville. */
  @Address() origin: string;
  @Address() destination: string;
}

@ApiTags('routing')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION, Role.COMPTA)
@Controller('routing')
export class RoutingController {
  constructor(private readonly routing: RoutingService) {}

  /**
   * Km de l'aller estimés par itinéraire. Répond toujours 200 : `ok: false` avec un message clair si le service est
   * injoignable, trop lent ou ne trouve pas l'adresse (le formulaire reste utilisable, saisie manuelle possible).
   * Les péages ne sont pas calculés.
   */
  @Post('estimate')
  @HttpCode(200)
  estimate(@Body() dto: EstimateRouteDto) {
    return this.routing.estimate(dto.origin, dto.destination);
  }
}
