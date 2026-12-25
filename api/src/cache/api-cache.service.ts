import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { inBackground } from '../common/background.js';
import { ApiCacheRepository } from './api-cache.repository.js';

/**
 * Fresh lifetimes vary by up to this much either way, so the hundreds of entries one cold run writes don't all go
 * stale on the same day.
 */
const TTL_JITTER = 0.2;
/** How long past its fresh lifetime an entry is still served while being refreshed: this many lifetimes. */
const STALE_FACTOR = 3;

interface Hit<T> {
  value: T;
  isStale: boolean;
}

/** One request for many keys. It returns a value for each of them: null included, so misses are cached too. */
type LoadMany<T> = (keys: string[]) => Promise<Map<string, T>>;

/**
 * Caches one kind of API response (say, Last.fm artist tags) in the api_cache table, stale-while-revalidate:
 * a fresh entry is served as is; a stale one is served at once and refreshed in the background (its requests wait
 * behind foreground ones, see RequestQueue); one too old even for that, or none, is loaded while you wait.
 */
export class CachedLoader<T> {
  /** Requests under way, by each key they bring: concurrent callers for the same key share one. */
  readonly #inFlight = new Map<string, Promise<Map<string, T>>>();
  /** Background refreshes under way, by key, so a stale entry is refreshed once however often it is read. */
  readonly #refreshing = new Map<string, Promise<void>>();

  constructor(
    private readonly repository: ApiCacheRepository,
    private readonly namespace: string,
    private readonly ttlMs: number,
    private readonly staleMs: number,
    private readonly logger: Logger,
    private readonly random: () => number = Math.random,
  ) {}

  /** The stored value, fresh or stale; otherwise runs `load`, stores the result (null included) and returns it. */
  async get(key: string, load: () => Promise<T>): Promise<T> {
    const loadKey: LoadMany<T> = async () => new Map([[key, await load()]]);
    const hit = this.#find(key);
    if (hit) {
      if (hit.isStale) {
        this.#refresh([key], loadKey);
      }
      return hit.value;
    }
    const [value] = (await this.#loadMissing([key], loadKey)).values();
    return value;
  }

  /**
   * `get` for many keys with one batched request: `load` receives only the keys missing from the cache. Stale keys
   * are served and refreshed with one more batched request in the background.
   */
  async getMany(keys: string[], load: LoadMany<T>): Promise<Map<string, T>> {
    const values = new Map<string, T>();
    const missing: string[] = [];
    const stale: string[] = [];
    for (const key of new Set(keys)) {
      const hit = this.#find(key);
      if (hit) {
        values.set(key, hit.value);
        if (hit.isStale) {
          stale.push(key);
        }
      } else {
        missing.push(key);
      }
    }

    this.#refresh(stale, load);
    return missing.length > 0 ? new Map([...values, ...(await this.#loadMissing(missing, load))]) : values;
  }

  /** Settles once every background refresh started so far has: for tests. */
  async idle(): Promise<void> {
    await Promise.all(this.#refreshing.values());
  }

  /** Loads and stores `keys` with one request, but for those another caller is loading already: it waits for these. */
  async #loadMissing(keys: string[], load: LoadMany<T>): Promise<Map<string, T>> {
    const due = keys.filter((key) => !this.#inFlight.has(key));
    if (due.length > 0) {
      const request = load(due)
        .then((loaded) => {
          this.#save(loaded);
          return loaded;
        })
        .finally(() => due.forEach((key) => this.#inFlight.delete(key)));
      due.forEach((key) => this.#inFlight.set(key, request));
    }

    const requests = new Set(keys.flatMap((key) => this.#inFlight.get(key) ?? []));
    const loaded = (await Promise.all(requests)).flatMap((values) => [...values]);
    // Another caller's request brings its other keys too.
    const wanted = new Set(keys);
    return new Map(loaded.filter(([key]) => wanted.has(key)));
  }

  /**
   * Reloads stale entries in the background, but for those being reloaded already. A failure only costs the
   * refresh: the stale value stays.
   */
  #refresh(stale: string[], load: LoadMany<T>): void {
    const due = stale.filter((key) => !this.#refreshing.has(key));
    if (due.length === 0) {
      return;
    }
    const refreshing = inBackground(() => load(due))
      .then((loaded) => this.#save(loaded))
      .catch((error: unknown) =>
        this.logger.warn(`Refreshing ${due.length} stale ${this.namespace} entries failed: ${String(error)}`),
      )
      .finally(() => due.forEach((key) => this.#refreshing.delete(key)));
    due.forEach((key) => this.#refreshing.set(key, refreshing));
  }

  #fullKey(key: string): string {
    return `${this.namespace}:${key}`;
  }

  /** Wrapped so a cached null is told apart from a miss. */
  #find(key: string): Hit<T> | null {
    const now = new Date().toISOString();
    const row = this.repository.findUsable(this.#fullKey(key), now);
    return row ? { value: JSON.parse(row.value), isStale: row.expires_at <= now } : null;
  }

  #save(values: Map<string, T>): void {
    for (const [key, value] of values) {
      const expiresAt = Date.now() + this.ttlMs * (1 + TTL_JITTER * (2 * this.random() - 1));
      this.repository.save({
        key: this.#fullKey(key),
        value: JSON.stringify(value),
        expires_at: new Date(expiresAt).toISOString(),
        stale_until: new Date(expiresAt + this.staleMs).toISOString(),
      });
    }
  }
}

/** Hands out cached loaders; failed loads are never stored, so errors are retried next time. */
@Injectable()
export class ApiCacheService implements OnModuleInit {
  private readonly logger = new Logger(ApiCacheService.name);

  constructor(private readonly repository: ApiCacheRepository) {}

  onModuleInit(): void {
    const removed = this.repository.deleteUnusable(new Date().toISOString());
    if (removed > 0) {
      this.logger.log(`Removed ${removed} cache entries too old even to serve stale`);
    }
  }

  /** Fresh for about `ttlMs` (±20%), then served stale while refreshed for `staleMs` more (3 × `ttlMs`). */
  loader<T>(namespace: string, ttlMs: number, staleMs = ttlMs * STALE_FACTOR): CachedLoader<T> {
    return new CachedLoader<T>(this.repository, namespace, ttlMs, staleMs, this.logger);
  }
}
