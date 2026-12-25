import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { ArtistNeighbourhood } from '../models.js';
import { ExploreQueryDto } from './dto/explore-query.dto.js';
import { ExploreService } from './explore.service.js';

/** Only Last.fm is asked, but behind the login like the rest of the API: it spends the app's Last.fm quota. */
@Controller('explore')
@UseGuards(SessionGuard)
export class ExploreController {
  constructor(private readonly exploreService: ExploreService) {}

  /** An artist's similar-artist neighbourhood, for the Explore map. */
  @Get()
  neighbourhood(@Query() query: ExploreQueryDto): Promise<ArtistNeighbourhood> {
    return this.exploreService.neighbourhood(query.artist);
  }
}
