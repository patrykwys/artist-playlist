import { DEMONYMS, countryNamed } from '../engine/places.js';
import type { TagMap } from '../engine/tags.js';

/** Weight (0–100) from which an artist's own nationality tag says where they are from: Kneecap's "irish" is 100. */
const OWN_TAG_MIN_WEIGHT = 5;

/**
 * The country an artist's own Last.fm tags name ("irish", "poland"), the strongest one, or null. For artists
 * MusicBrainz can't place: Last.fm often has no MusicBrainz id for them, but its listeners tag where they are from.
 */
export function countryOfTags(tags: readonly { name: string; count: number }[]): string | null {
  const named = tags
    .filter((tag) => tag.count >= OWN_TAG_MIN_WEIGHT && countryNamed(tag.name) !== null)
    .sort((a, b) => b.count - a.count);
  return named.length > 0 ? countryNamed(named[0].name) : null;
}

/**
 * Whether `genre` (normalised) is what the artist is mainly tagged with: no tag outweighs the strongest one that
 * names it ("hip hop", "irish hip hop", "underground hip hop" all name hip hop). Kojaque's hip hop (100) is;
 * Intox's irish hip hop (66) is not, under hardcore punk (100).
 */
export function isMainlyTagged(tags: TagMap, genre: string): boolean {
  const names = new RegExp(`(^| )${genre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`);
  const strongest = Math.max(0, ...tags.values());
  const genreWeight = Math.max(0, ...[...tags].filter(([tag]) => names.test(tag)).map(([, weight]) => weight));
  return genreWeight > 0 && genreWeight >= strongest;
}

/**
 * Last.fm tags for `genre` as made in `country`: nationalTags('hip hop', 'IE') → ['irish hip hop', 'irish hip-hop'].
 * Both spellings, since Last.fm keeps "hip hop" and "hip-hop" apart. Empty for a country without a known demonym.
 */
export function nationalTags(genre: string, country: string): string[] {
  const name = genre.trim().toLowerCase();
  const spellings = [...new Set([name, name.replace(/ /g, '-'), name.replace(/-/g, ' ')])];
  return (DEMONYMS[country] ?? []).flatMap((demonym) => spellings.map((spelling) => `${demonym} ${spelling}`));
}
