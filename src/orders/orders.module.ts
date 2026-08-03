import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { RecipesModule } from '../recipes/recipes.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [RecipesModule, EventsModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
