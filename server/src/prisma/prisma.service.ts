import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Beaucoup de demandes au même instant : attendre son tour 10 secondes plutôt qu'échouer au bout de 2 (valeur par défaut)
    super({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
