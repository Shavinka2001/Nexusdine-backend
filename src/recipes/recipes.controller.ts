import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/types/jwt-payload';
import { UpsertRecipeDto } from './dto/upsert-recipe.dto';
import { RecipesService } from './recipes.service';

@Controller('products')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.OWNER, UserRole.MANAGER)
export class RecipesController {
  constructor(private readonly recipesService: RecipesService) {}

  @Get(':productId/recipe')
  getRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Param('productId') productId: string,
  ) {
    return this.recipesService.getRecipe(user.tenantId, productId);
  }

  @Post(':productId/recipe')
  upsertRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Param('productId') productId: string,
    @Body() dto: UpsertRecipeDto,
  ) {
    return this.recipesService.upsertRecipe(user.tenantId, productId, dto);
  }
}
