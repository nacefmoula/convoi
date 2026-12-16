import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../../common/auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';

/** Lecture seule pour l'instant (nécessaire aux missions) ; la gestion viendra avec les factures. */
@ApiTags('clients')
@ApiBearerAuth()
@Roles(Role.COMPTA, Role.EXPLOITATION)
@Controller('clients')
export class ClientsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list() {
    return this.prisma.client.findMany({
      where: { isActive: true },
      select: { id: true, name: true, city: true },
      orderBy: { name: 'asc' },
    });
  }
}
