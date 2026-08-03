import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl) {
      throw new Error(
        'DATABASE_URL is not set. Add it to nexusdine-backend/.env (Neon PostgreSQL connection string).',
      );
    }

    super({
      datasources: {
        db: { url: databaseUrl },
      },
      log:
        process.env.NODE_ENV === 'development'
          ? ['warn', 'error']
          : ['error'],
    });
  }

  async onModuleInit() {
    try {
      await this.$connect();
      this.logger.log('Connected to PostgreSQL via Prisma');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown database error';

      this.logger.error(
        `Failed to connect to the database. Check DATABASE_URL / Neon status. Reason: ${message}`,
      );

      // Re-throw so NestJS aborts boot instead of serving a half-ready API
      throw new Error(
        `Prisma database connection failed on startup: ${message}`,
      );
    }
  }

  async onModuleDestroy() {
    try {
      await this.$disconnect();
      this.logger.log('Disconnected from PostgreSQL');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown disconnect error';
      this.logger.warn(`Error while disconnecting Prisma: ${message}`);
    }
  }
}
