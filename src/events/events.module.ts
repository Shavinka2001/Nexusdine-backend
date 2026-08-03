import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EventsGateway } from './events.gateway';
import { TableSessionService } from './table-session.service';

@Module({
  imports: [PrismaModule],
  providers: [TableSessionService, EventsGateway],
  exports: [EventsGateway, TableSessionService],
})
export class EventsModule {}
