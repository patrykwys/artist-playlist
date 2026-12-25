import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormField, form, maxLength, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowRight, LucideCheck, LucideCompass, LucidePlus } from '@lucide/angular';
import { formatCompact } from '../core/format';
import { ArtistDiscComponent } from '../engine/artist-disc.component';
import { artistKey } from '../engine/artists';
import { ExploreStore } from '../explore/explore.store';
import { PlacedArtist } from '../explore/map-layout';
import { SeedsStore } from '../seeds/seeds.store';

const MAX_NAME_LENGTH = 200;

/**
 * The Explore tab: an artist's similar-artist neighbourhood on Last.fm as a map. Picking an artist shows their
 * details; from there the map can move on to them or they can go into the generator's seeds. The artist in the
 * middle is in the URL (?artist=), so the back button walks back through the map.
 */
@Component({
  selector: 'app-explore-page',
  imports: [RouterLink, FormField, ArtistDiscComponent, LucideArrowRight, LucideCheck, LucideCompass, LucidePlus],
  templateUrl: './explore-page.component.html',
  styleUrl: './explore-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExplorePageComponent {
  /** ?artist=, bound by the router. */
  readonly artist = input<string>();

  protected readonly store = inject(ExploreStore);
  protected readonly seeds = inject(SeedsStore);
  readonly #router = inject(Router);

  protected readonly search = signal({ artist: '' });
  protected readonly searchForm = form(this.search, (path) => {
    required(path.artist, { message: 'Which artist?' });
    maxLength(path.artist, MAX_NAME_LENGTH, { message: 'That name is too long' });
  });

  /** Everyone on the map but the artist in the middle, most similar first. */
  protected readonly neighbours = computed(() => this.store.layout()?.artists.slice(1) ?? []);
  /** Your artist seeds, as places to start from. */
  protected readonly seedArtists = computed(() =>
    this.seeds.seeds().flatMap((seed) => (seed.type === 'artist' ? [seed.name] : [])),
  );

  constructor() {
    this.store.open(computed(() => this.artist() ?? ''));
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const artist = this.search().artist.trim();
    if (artist !== '') {
      this.explore(artist);
      this.search.set({ artist: '' });
    }
  }

  protected explore(artist: string): void {
    if (artist === this.artist()) {
      // The router ignores the address it is already at, and a lookup that failed there can be tried again.
      this.store.open(artist);
    } else {
      void this.#router.navigate(['/explore'], { queryParams: { artist } });
    }
  }

  protected isSeed(artist: PlacedArtist): boolean {
    return this.store.seededKeys().has(artistKey(artist.name));
  }

  protected percent(match: number): number {
    return Math.round(match * 100);
  }

  protected listeners(artist: PlacedArtist): string {
    return artist.listeners === null ? 'Listeners unknown' : `${formatCompact(artist.listeners)} listeners`;
  }

  /** What a screen reader says for a disc on the map. */
  protected describe(artist: PlacedArtist): string {
    const similarity = artist.match === null ? 'in the middle' : `${this.percent(artist.match)}% similar`;
    return `${artist.name}, ${similarity}, ${this.listeners(artist)}`;
  }
}
