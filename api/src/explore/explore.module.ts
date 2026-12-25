import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { LastfmModule } from '../lastfm/lastfm.module.js';
import { ExploreController } from './explore.controller.js';
import { ExploreService } from './explore.service.js';

@Module({
  imports: [AuthModule, LastfmModule],
  controllers: [ExploreController],
  providers: [ExploreService],
})
export class ExploreModule {}
