import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { RecipesModule } from '../recipes/recipes.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { StaffDiscountService } from './staff-discount.service';

@Module({
  imports: [RecipesModule, EventsModule],
  controllers: [OrdersController],
  providers: [OrdersService, StaffDiscountService],
  exports: [OrdersService, StaffDiscountService],
})
export class OrdersModule {}
