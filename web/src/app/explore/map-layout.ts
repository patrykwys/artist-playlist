import { ArtistNeighbourhood, MapArtist } from '../core/models';
import { hueOf } from '../engine/artists';

/** Map coordinates are percentages of the (square) map, the artist in the middle at 50, 50. */
const MIDDLE = 50;
/** The most similar neighbour sits this far from the middle, the least similar one this far. */
const NEAREST = 26;
const FARTHEST = 44;
/** Listeners at which a disc grows to the next size. */
const MEDIUM_FROM = 100_000;
const LARGE_FROM = 1_000_000;
const LEGEND_TAGS = 6;

export interface PlacedArtist extends MapArtist {
  x: number;
  y: number;
  size: 'small' | 'medium' | 'large';
  /** The colour of the artist's top tag; null without tags (the disc keeps its default colour). */
  hue: number | null;
  /** Similarity to the artist in the middle; null for that artist. */
  match: number | null;
  isMiddle: boolean;
}

export interface PlacedLink {
  /** Unique on the map, and new whenever the artist in the middle changes. */
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** From the middle out to a neighbour, or between two neighbours that are similar to each other. */
  kind: 'spoke' | 'link';
}

export interface MapLayout {
  /** The artist in the middle first, then the neighbours, most similar first. */
  artists: PlacedArtist[];
  links: PlacedLink[];
  /** The top tags on the map with their colours, the most common first. */
  legend: { tag: string; hue: number }[];
}

/**
 * Places a neighbourhood on a radial map: the more similar a neighbour, the closer to the middle; neighbours
 * sharing a top tag sit next to each other round the circle (and share its colour); discs grow with listeners.
 */
export function layoutMap({ artist, neighbours, links }: ArtistNeighbourhood): MapLayout {
  const groups = new Map<string, typeof neighbours>();
  for (const neighbour of neighbours) {
    const tag = topTag(neighbour);
    groups.set(tag, [...(groups.get(tag) ?? []), neighbour]);
  }
  const bySize = [...groups].sort(([, a], [, b]) => b.length - a.length);
  const ordered = bySize.flatMap(([, group]) => group);
  const matches = neighbours.map((neighbour) => neighbour.match);
  const [lowest, highest] = [Math.min(...matches), Math.max(...matches)];

  const placed = ordered.map((neighbour, index): PlacedArtist => {
    const closeness = highest > lowest ? (neighbour.match - lowest) / (highest - lowest) : 1;
    const distance = FARTHEST - closeness * (FARTHEST - NEAREST);
    // Clockwise from the top.
    const angle = (index / ordered.length) * 2 * Math.PI - Math.PI / 2;
    return {
      ...place(neighbour, MIDDLE + distance * Math.cos(angle), MIDDLE + distance * Math.sin(angle)),
      match: neighbour.match,
    };
  });
  const middle: PlacedArtist = { ...place(artist, MIDDLE, MIDDLE), size: 'large', isMiddle: true };
  const byName = new Map(placed.map((neighbour) => [neighbour.name, neighbour]));

  // Keyed by the middle too: lines can't move with the artists, so a new middle draws them all afresh.
  const spokes = placed.map((neighbour) => line(`${artist.name}>${neighbour.name}`, middle, neighbour, 'spoke'));
  const between = links.flatMap(({ from, to }) => {
    const [a, b] = [byName.get(from), byName.get(to)];
    return a && b ? [line(`${artist.name}:${from}|${to}`, a, b, 'link')] : [];
  });

  return {
    artists: [middle, ...[...placed].sort((a, b) => (b.match ?? 0) - (a.match ?? 0))],
    links: [...spokes, ...between],
    legend: bySize
      .filter(([tag]) => tag !== '')
      .slice(0, LEGEND_TAGS)
      .map(([tag]) => ({ tag, hue: hueOf(tag) })),
  };
}

function place(artist: MapArtist, x: number, y: number): PlacedArtist {
  const tag = topTag(artist);
  return {
    ...artist,
    x,
    y,
    size: sizeOf(artist.listeners),
    hue: tag ? hueOf(tag) : null,
    match: null,
    isMiddle: false,
  };
}

function line(key: string, from: PlacedArtist, to: PlacedArtist, kind: PlacedLink['kind']): PlacedLink {
  return { key, x1: from.x, y1: from.y, x2: to.x, y2: to.y, kind };
}

/** Lower-cased, so "Hip-Hop" and "hip-hop" are one colour. '' without tags. */
function topTag(artist: MapArtist): string {
  return artist.tags[0]?.toLowerCase() ?? '';
}

function sizeOf(listeners: number | null): PlacedArtist['size'] {
  if (listeners === null || listeners < MEDIUM_FROM) {
    return 'small';
  }
  return listeners < LARGE_FROM ? 'medium' : 'large';
}
