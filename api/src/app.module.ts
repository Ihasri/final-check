import { Module } from '@nestjs/common';
import { ClientsModule } from './clients/clients.module';
import { ChecksModule } from './checks/checks.module';

@Module({
  imports: [ClientsModule, ChecksModule],
})
export class AppModule {}
