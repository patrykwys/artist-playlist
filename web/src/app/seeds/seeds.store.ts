import { computed, inject } from '@angular/core';
import { tapResponse } from '@ngrx/operators';
import { patchState, signalStore, withComputed, withMethods, withProps, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, map, pipe, switchMap, tap, timer } from 'rxjs';
import { ApiService } from '../core/api.service';
import { EMPTY_RESULTS, SearchResults, Seed, seedKey } from '../core/models';
import { withErrors, withLoading } from '../core/store-features';

const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 300;

interface SeedsState {
  query: string;
  results: SearchResults;
  seeds: Seed[];
}

export const SeedsStore = signalStore(
  { providedIn: 'root' },
  withState<SeedsState>({ query: '', results: EMPTY_RESULTS, seeds: [] }),
  withLoading(),
  withErrors(),
  withProps(() => ({ _api: inject(ApiService) })),
  withComputed(({ seeds }) => ({
    seedKeys: computed(() => new Set(seeds().map(seedKey))),
    hasSeeds: computed(() => seeds().length > 0),
  })),
  withMethods((store) => {
    const search = rxMethod<string>(
      pipe(
        tap((query) => patchState(store, { query })),
        map((query) => query.trim()),
        // The wait is inside, so any change of the text drops the search before it at once, also one already sent.
        switchMap((query) => {
          if (query.length < MIN_QUERY_LENGTH) {
            patchState(store, { results: EMPTY_RESULTS });
            return EMPTY;
          }
          store._startLoading();
          return timer(DEBOUNCE_MS).pipe(
            switchMap(() => store._api.search(query)),
            tapResponse({
              next: (results) => {
                store.clearError();
                patchState(store, { results });
              },
              error: (error) => store._setError(error),
              finalize: () => store._stopLoading(),
            }),
          );
        }),
      ),
    );

    return {
      search,
      add(seed: Seed): void {
        if (store.seedKeys().has(seedKey(seed))) {
          return;
        }
        patchState(store, { seeds: [...store.seeds(), seed] });
        search('');
      },
      remove(seed: Seed): void {
        const key = seedKey(seed);
        patchState(store, { seeds: store.seeds().filter((item) => seedKey(item) !== key) });
      },
      /** Called once a playlist is generated, so the next one starts from scratch. */
      clear(): void {
        patchState(store, { seeds: [] });
      },
    };
  }),
);
