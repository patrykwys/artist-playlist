import { Injectable } from '@nestjs/common';
import { SpotifyAuthService } from '../auth/spotify-auth.service.js';
import type { Session } from '../auth/session.service.js';
import { RequestQueue, fetchOk } from '../common/http.js';
import { SpotifyTrackHit } from '../engine/track-matching.js';
import { ArtistSeed, PlaylistTrack, YearRange } from '../models.js';

const BASE_URL = 'https://api.spotify.com/v1';
/** Stands in for "no lower limit" in a year:from-to search. */
const EARLIEST_YEAR = 1900;
const SEARCH_LIMIT = 10; // Development Mode maximum since February 2026
const ADD_ITEMS_CHUNK = 100;
const PAGE_LIMIT = 50; // maximum for /me/playlists and /playlists/{id}/items
const MAX_LIBRARY_PAGES = 20; // up to 1,000 playlists scanned

export interface PlaylistSummary {
  id: string;
  name: string;
  description: string | null;
  snapshotId: string;
  ownerId: string;
  url: string;
  imageUrl: string | null;
}

export interface PlaylistLibrary {
  playlists: PlaylistSummary[];
  /** False when the library is bigger than MAX_LIBRARY_PAGES, so missing playlists may still exist. */
  complete: boolean;
}

export interface PlaylistEntry {
  addedAt: string | null;
  track: PlaylistTrack;
}

interface SpotifyImage {
  url: string;
  width: number | null;
}

interface SpotifyArtist {
  id: string;
  name: string;
  images?: SpotifyImage[];
}

interface SpotifyTrack {
  uri: string;
  name: string;
  duration_ms: number;
  artists: { name: string }[];
  /** release_date is "1997", "1997-05" or "1997-05-21", depending on how precisely Spotify knows it. */
  album?: { images?: SpotifyImage[]; release_date?: string };
}

interface ArtistSearchResponse {
  artists: { items: (SpotifyArtist | null)[] };
}

interface TrackSearchResponse {
  tracks: { items: (SpotifyTrack | null)[] };
}

interface PlaylistResponse {
  id: string;
  external_urls: { spotify: string };
}

interface SnapshotResponse {
  snapshot_id: string;
}

interface Page<T> {
  items: (T | null)[];
  next: string | null;
}

interface SimplifiedPlaylist {
  id: string;
  name: string;
  description: string | null;
  snapshot_id: string;
  owner: { id: string };
  external_urls: { spotify: string };
  images: SpotifyImage[] | null;
}

interface PlaylistItem {
  added_at: string | null;
  is_local: boolean;
  item: (SpotifyTrack & { type: 'track' }) | { type: 'episode' } | null;
}

@Injectable()
export class SpotifyApiService {
  readonly #queue = new RequestQueue(120);

  constructor(private readonly auth: SpotifyAuthService) {}

  async searchArtists(session: Session, query: string): Promise<ArtistSeed[]> {
    const params = new URLSearchParams({ q: query, type: 'artist', limit: String(SEARCH_LIMIT) });
    const response = await this.#request<ArtistSearchResponse>(session, `/search?${params}`);
    return response.artists.items
      .filter((artist): artist is SpotifyArtist => artist !== null)
      .map((artist) => ({ type: 'artist', id: artist.id, name: artist.name, imageUrl: pickImage(artist.images, 64) }));
  }

  /** Field-filtered search first; plain-text search as a fallback when the filters find nothing. */
  async searchTracks(session: Session, artist: string, title: string): Promise<SpotifyTrackHit[]> {
    const filtered = await this.#searchTracks(session, `track:${clean(title)} artist:${clean(artist)}`);
    return filtered.length > 0 ? filtered : this.#searchTracks(session, `${clean(artist)} ${clean(title)}`);
  }

  /** The artist's tracks released in those years, as Spotify ranks them (its most popular first, roughly). */
  async searchTracksInYears(session: Session, artist: string, years: YearRange): Promise<SpotifyTrackHit[]> {
    const from = years.min ?? EARLIEST_YEAR;
    const to = years.max ?? new Date().getFullYear() + 1;
    return this.#searchTracks(session, `artist:${clean(artist)} year:${from}-${to}`);
  }

  async createPlaylist(session: Session, name: string, description: string): Promise<{ id: string; url: string }> {
    const playlist = await this.#request<PlaylistResponse>(session, '/me/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, description, public: false }),
    });
    return { id: playlist.id, url: playlist.external_urls.spotify };
  }

  /** Appends in chunks of 100 and returns the playlist's snapshot id after the last chunk. */
  async addItems(session: Session, playlistId: string, uris: string[]): Promise<string | null> {
    let snapshotId: string | null = null;
    for (let start = 0; start < uris.length; start += ADD_ITEMS_CHUNK) {
      const response = await this.#request<SnapshotResponse>(session, `/playlists/${playlistId}/items`, {
        method: 'POST',
        body: JSON.stringify({ uris: uris.slice(start, start + ADD_ITEMS_CHUNK) }),
      });
      snapshotId = response.snapshot_id;
    }
    return snapshotId;
  }

  /** Takes a playlist out of the user's library, which is all that deleting one means in Spotify. */
  async removePlaylist(session: Session, playlistId: string): Promise<void> {
    const params = new URLSearchParams({ uris: `spotify:playlist:${playlistId}` });
    await this.#send(session, `/me/library?${params}`, { method: 'DELETE' });
  }

  /** Every playlist in the user's library (owned and followed), as Spotify orders them. */
  async myPlaylists(session: Session): Promise<PlaylistLibrary> {
    const { items, complete } = await this.#pages<SimplifiedPlaylist>(session, '/me/playlists', MAX_LIBRARY_PAGES);
    const playlists = items.map((playlist) => ({
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      snapshotId: playlist.snapshot_id,
      ownerId: playlist.owner.id,
      url: playlist.external_urls.spotify,
      imageUrl: pickImage(playlist.images ?? undefined, 300),
    }));
    return { playlists, complete };
  }

  /** Tracks of a playlist the user owns or collaborates on (Spotify returns 403 for others). */
  async playlistItems(session: Session, playlistId: string): Promise<PlaylistEntry[]> {
    const { items } = await this.#pages<PlaylistItem>(session, `/playlists/${playlistId}/items`, Number.POSITIVE_INFINITY);
    return items.flatMap((entry) => {
      const track = entry.item;
      if (entry.is_local || !track || track.type !== 'track') {
        return [];
      }
      return [
        {
          addedAt: entry.added_at,
          track: {
            uri: track.uri,
            title: track.name,
            artist: track.artists.at(0)?.name ?? '',
            durationMs: track.duration_ms,
            imageUrl: pickImage(track.album?.images, 300),
          },
        },
      ];
    });
  }

  async #pages<T>(session: Session, path: string, maxPages: number): Promise<{ items: T[]; complete: boolean }> {
    const items: T[] = [];
    for (let page = 0; page < maxPages; page++) {
      const params = new URLSearchParams({ limit: String(PAGE_LIMIT), offset: String(page * PAGE_LIMIT) });
      const response = await this.#request<Page<T>>(session, `${path}?${params}`);
      items.push(...response.items.filter((item): item is T => item !== null));
      if (!response.next) {
        return { items, complete: true };
      }
    }
    return { items, complete: false };
  }

  async #searchTracks(session: Session, query: string): Promise<SpotifyTrackHit[]> {
    const params = new URLSearchParams({ q: query, type: 'track', limit: String(SEARCH_LIMIT) });
    const response = await this.#request<TrackSearchResponse>(session, `/search?${params}`);
    return response.tracks.items
      .filter((track): track is SpotifyTrack => track !== null)
      .map((track) => ({
        uri: track.uri,
        name: track.name,
        artists: track.artists.map((artist) => artist.name),
        durationMs: track.duration_ms,
        imageUrl: pickImage(track.album?.images, 300),
        releaseYear: releaseYear(track.album?.release_date),
      }));
  }

  async #request<T>(session: Session, path: string, init?: RequestInit): Promise<T> {
    const response = await this.#send(session, path, init);
    const data: T = await response.json();
    return data;
  }

  async #send(session: Session, path: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.auth.accessToken(session);
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    return fetchOk('Spotify', `${BASE_URL}${path}`, { ...init, headers }, this.#queue);
  }
}

/** The smallest image at least `minWidth` wide (Spotify sends 64, 300 and 640 px), else the largest there is. */
function pickImage(images: SpotifyImage[] | undefined, minWidth: number): string | null {
  const sorted = [...(images ?? [])].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((image) => (image.width ?? 0) >= minWidth) ?? sorted.at(-1))?.url ?? null;
}

/** Spotify sends "0000" for releases it has no date for. */
function releaseYear(date: string | undefined): number | null {
  const year = Number(date?.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
}

/** Quotes and colons would be read as search syntax. */
function clean(value: string): string {
  return value.replace(/["':]/g, ' ').replace(/\s+/g, ' ').trim();
}
