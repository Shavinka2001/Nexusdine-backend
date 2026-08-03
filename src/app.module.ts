import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AnalyticsModule } from './analytics/analytics.module';
import { AuthModule } from './auth/auth.module';
import { BranchesModule } from './branches/branches.module';
import { WhatsAppModule } from './common/whatsapp.module';
import { CustomersModule } from './customers/customers.module';
import { EventsModule } from './events/events.module';
import { ExpensesModule } from './expenses/expenses.module';
import { FeedbackModule } from './feedback/feedback.module';
import { IngredientsModule } from './ingredients/ingredients.module';
import { LoyaltyModule } from './loyalty/loyalty.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProductsModule } from './products/products.module';
import { PublicModule } from './public/public.module';
import { RecipesModule } from './recipes/recipes.module';
import { RestaurantsModule } from './restaurants/restaurants.module';
import { SuperAdminModule } from './super-admin/super-admin.module';
import { SuppliersModule } from './suppliers/suppliers.module';
import { TablesModule } from './tables/tables.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 120,
      },
    ]),
    PrismaModule,
    WhatsAppModule,
    AuthModule,
    UsersModule,
    RestaurantsModule,
    BranchesModule,
    ProductsModule,
    OrdersModule,
    TablesModule,
    CustomersModule,
    LoyaltyModule,
    ExpensesModule,
    AnalyticsModule,
    SuppliersModule,
    IngredientsModule,
    RecipesModule,
    EventsModule,
    PublicModule,
    FeedbackModule,
    SuperAdminModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
