import { computed, inject } from '@angular/core';
import { tapResponse } from '@ngrx/operators';
import { patchState, signalStore, withComputed, withMethods, withProps, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, concatMap, filter, map, pipe, switchMap, tap } from 'rxjs';
import { ApiService } from '../core/api.service';
import { ArtistNeighbourhood } from '../core/models';
import { withErrors, withLoading } from '../core/store-features';
import { artistKey } from '../engine/artists';
import { SeedsStore } from '../seeds/seeds.store';
import { layoutMap } from './map-layout';

/** Artists explored so far that stay one click away. */
const TRAIL_LENGTH = 8;

interface ExploreState {
  neighbourhood: ArtistNeighbourhood | null;
  /** Artists explored so far, the latest last. */
  trail: string[];
  /** The artist whose details show beside the map; null = the one in the middle. */
  selected: string | null;
  /** An "Add as seed" waiting for Spotify to find the artist. */
  addingSeed: string | null;
  /** Why the last "Add as seed" didn't add anything. */
  seedProblem: string | null;
}

/** The Explore tab: the map on screen, kept while you visit the other tabs. */
export const ExploreStore = signalStore(
  { providedIn: 'root' },
  withState<ExploreState>({ neighbourhood: null, trail: [], selected: null, addingSeed: null, seedProblem: null }),
  withLoading(),
  withErrors(),
  withProps(() => ({ _api: inject(ApiService), _seeds: inject(SeedsStore) })),
  withComputed(({ neighbourhood, _seeds }) => ({
    layout: computed(() => {
      const current = neighbourhood();
      return current ? layoutMap(current) : null;
    }),
    /** Artists already among the generator's seeds, by artistKey. */
    seededKeys: computed(
      () => new Set(_seeds.seeds().flatMap((seed) => (seed.type === 'artist' ? [artistKey(seed.name)] : []))),
    ),
  })),
  withComputed(({ layout, selected }) => ({
    selectedArtist: computed(() => {
      const artists = layout()?.artists ?? [];
      return artists.find((artist) => artist.name === selected()) ?? artists[0] ?? null;
    }),
  })),
  withMethods((store) => ({
    /**
     * Loads `artist`'s map. One already on screen isn't loaded again, but a lookup still on its way for another
     * artist is dropped: its map would replace this one. A failed lookup keeps the map that was there.
     */
    open: rxMethod<string>(
      pipe(
        map((artist) => artist.trim()),
        filter((artist) => artist !== ''),
        switchMap((artist) => {
          if (artistKey(artist) === artistKey(store.neighbourhood()?.artist.name ?? '')) {
            store.clearError();
            return EMPTY;
          }
          store._startLoading();
          return store._api.explore(artist).pipe(
            tapResponse({
              next: (neighbourhood) => {
                store.clearError();
                patchState(store, {
                  neighbourhood,
                  selected: null,
                  seedProblem: null,
                  trail: visit(store.trail(), neighbourhood.artist.name),
                });
              },
              error: (error) => store._setError(error),
              finalize: () => store._stopLoading(),
            }),
          );
        }),
      ),
    ),
    select(artist: string): void {
      patchState(store, { selected: artist });
    },
    /**
     * Adds the artist to the generator's seeds. Seeds are Spotify artists and the map knows Last.fm names, so
     * Spotify is searched for the name first; only an exact match is added.
     */
    addSeed: rxMethod<string>(
      pipe(
        tap((artist) => patchState(store, { addingSeed: artist, seedProblem: null })),
        concatMap((artist) =>
          store._api.search(artist).pipe(
            tapResponse({
              next: ({ artists }) => {
                const found = artists.find((hit) => artistKey(hit.name) === artistKey(artist));
                if (found) {
                  store._seeds.add(found);
                }
                patchState(store, {
                  addingSeed: null,
                  seedProblem: found ? null : `Spotify has no artist called “${artist}”.`,
                });
              },
              error: () => patchState(store, { addingSeed: null, seedProblem: 'Spotify search failed. Try again.' }),
            }),
          ),
        ),
      ),
    ),
  })),
);

/** The trail with `artist` moved to its end (or added), keeping the latest few. */
function visit(trail: readonly string[], artist: string): string[] {
  const key = artistKey(artist);
  return [...trail.filter((name) => artistKey(name) !== key), artist].slice(-TRAIL_LENGTH);
}
