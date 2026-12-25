import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { artistKey } from '../engine/scoring.js';
import { topRawTags } from '../engine/tags.js';
import { LastfmApiService, SimilarArtist } from '../lastfm/lastfm-api.service.js';
import { ArtistNeighbourhood, MapArtist, MapLink, MapNeighbour } from '../models.js';

/** Neighbours around the artist: enough to show clusters, few enough to read (and to look up in seconds). */
const NEIGHBOURS = 12;
/** The engine asks Last.fm for this many similar artists too (candidate-pool.service.ts), so the cache is shared. */
const SIMILAR_LIMIT = 50;
const TAGS_PER_ARTIST = 3;

interface Profile {
  listeners: number | null;
  tags: string[];
  similar: SimilarArtist[];
}

/** The Explore map: an artist's closest similar artists on Last.fm and how they relate to each other. */
@Injectable()
export class ExploreService {
  private readonly logger = new Logger(ExploreService.name);

  constructor(private readonly lastfm: LastfmApiService) {}

  /**
   * `name`'s closest similar artists, each with its listeners and top tags, and the pairs of them that Last.fm
   * also lists as similar to each other. A lookup that fails for one neighbour leaves its details empty; the
   * artist itself must be found, or it throws NotFoundException.
   */
  async neighbourhood(name: string): Promise<ArtistNeighbourhood> {
    const info = await this.lastfm.artistInfo(name);
    if (!info) {
      throw new NotFoundException(`Last.fm doesn't know an artist called "${name}"`);
    }

    const [tags, similar] = await Promise.all([
      this.#orElse(this.lastfm.artistTopTags(info.name), [], `Tags of ${info.name}`),
      this.lastfm.similarArtists(info.name, SIMILAR_LIMIT),
    ]);
    const ownKey = artistKey(info.name);
    const closest = similar.filter((artist) => artistKey(artist.name) !== ownKey).slice(0, NEIGHBOURS);
    const profiles = await Promise.all(closest.map((artist) => this.#profile(artist.name)));

    const neighbours = closest.map(({ name: neighbour, match }, index): MapNeighbour => ({
      name: neighbour,
      listeners: profiles[index].listeners,
      tags: profiles[index].tags,
      match,
    }));
    const artist: MapArtist = {
      name: info.name,
      listeners: info.listeners,
      tags: topRawTags(tags, TAGS_PER_ARTIST),
    };
    return { artist, neighbours, links: linksBetween(neighbours, profiles) };
  }

  async #profile(name: string): Promise<Profile> {
    const [info, tags, similar] = await Promise.all([
      this.#orElse(this.lastfm.artistInfo(name), null, `Listeners of ${name}`),
      this.#orElse(this.lastfm.artistTopTags(name), [], `Tags of ${name}`),
      this.#orElse(this.lastfm.similarArtists(name, SIMILAR_LIMIT), [], `Similar artists of ${name}`),
    ]);
    return { listeners: info?.listeners ?? null, tags: topRawTags(tags, TAGS_PER_ARTIST), similar };
  }

  #orElse<T>(lookup: Promise<T>, fallback: T, what: string): Promise<T> {
    return lookup.catch((error: unknown): T => {
      this.logger.warn(`${what} lookup failed: ${String(error)}`);
      return fallback;
    });
  }
}

/** Neighbour pairs where either one lists the other among its similar artists, each pair once, closest first. */
function linksBetween(neighbours: readonly MapNeighbour[], profiles: readonly Profile[]): MapLink[] {
  const indexOf = new Map(neighbours.map((neighbour, index) => [artistKey(neighbour.name), index]));
  const pairs = new Set<string>();
  const links: MapLink[] = [];
  profiles.forEach(({ similar }, from) => {
    for (const { name } of similar) {
      const to = indexOf.get(artistKey(name));
      if (to === undefined || to === from) {
        continue;
      }
      const [first, second] = from < to ? [from, to] : [to, from];
      const pair = `${first}|${second}`;
      if (!pairs.has(pair)) {
        pairs.add(pair);
        links.push({ from: neighbours[first].name, to: neighbours[second].name });
      }
    }
  });
  return links;
}
