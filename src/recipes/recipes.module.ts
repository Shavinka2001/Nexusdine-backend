import { Module } from '@nestjs/common';
import { RecipesController } from './recipes.controller';
import { RecipesService } from './recipes.service';
import { StockService } from './stock.service';

@Module({
  controllers: [RecipesController],
  providers: [RecipesService, StockService],
  exports: [RecipesService, StockService],
})
export class RecipesModule {}
