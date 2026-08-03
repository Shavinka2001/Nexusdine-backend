import { HttpModule } from '@nestjs/axios';
import { Global, Module } from '@nestjs/common';
import { WhatsAppService } from './whatsapp.service';

@Global()
@Module({
  imports: [
    HttpModule.register({
      timeout: 15000,
      maxRedirects: 3,
    }),
  ],
  providers: [WhatsAppService],
  exports: [WhatsAppService],
})
export class WhatsAppModule {}
