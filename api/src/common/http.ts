import { isInBackground } from './background.js';

export class UpstreamError extends Error {
  constructor(
    readonly service: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const MAX_RETRIES = 3;
const RETRY_STATUSES = new Set([429, 503]);
/** What a Retry-After is held to, so a wrong one neither hammers the service nor hangs the request. */
const MIN_RETRY_WAIT_MS = 1000;
const MAX_RETRY_WAIT_MS = 30_000;
/** Covers connecting, the response and its body; without it a stalled connection hangs a request forever. */
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * `fetch` with a timeout, through `queue` when given. A GET that fails without an answer (timeout, DNS, connection
 * reset) is retried with backoff; other methods are not, since repeating a POST could create a playlist twice.
 * Each retry queues again: many requests failing at once must not come back at once, over the rate limit.
 * Throws UpstreamError (504) when the service never answered.
 */
export async function request(
  service: string,
  url: string,
  init: RequestInit = {},
  queue?: RequestQueue,
  attempt = 0,
): Promise<Response> {
  const send = (): Promise<Response> => fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  try {
    return await (queue ? queue.run(send) : send());
  } catch (error) {
    const isGet = (init.method ?? 'GET').toUpperCase() === 'GET';
    if (isGet && attempt < MAX_RETRIES) {
      await sleep(1000 * 2 ** attempt);
      return request(service, url, init, queue, attempt + 1);
    }
    const reason = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : '';
    throw new UpstreamError(service, 504, `${service} did not answer${reason ? ` (${reason})` : ''}`);
  }
}

/**
 * A 2xx answer through `queue` (when given), retrying on 429 and 503 (honours Retry-After; MusicBrainz answers 503
 * when busy). The limit is the whole app's, not one request's, so the wait holds the queue back for everyone and
 * the retry queues again. Throws UpstreamError on any other non-2xx, or when the service never answered.
 */
export async function fetchOk(
  service: string,
  url: string,
  init: RequestInit = {},
  queue?: RequestQueue,
  attempt = 0,
): Promise<Response> {
  const response = await request(service, url, init, queue);

  if (RETRY_STATUSES.has(response.status) && attempt < MAX_RETRIES) {
    const waitMs = retryWaitMs(response.headers.get('retry-after'));
    if (queue) {
      queue.pauseFor(waitMs);
    } else {
      await sleep(waitMs);
    }
    return fetchOk(service, url, init, queue, attempt + 1);
  }

  if (!response.ok) {
    const body = await response.text();
    throw new UpstreamError(service, response.status, `${service} ${response.status}: ${body.slice(0, 300)}`);
  }
  return response;
}

/** The JSON body of a `fetchOk` answer. */
export async function fetchJson<T>(
  service: string,
  url: string,
  init: RequestInit = {},
  queue?: RequestQueue,
): Promise<T> {
  const response = await fetchOk(service, url, init, queue);
  const data: T = await response.json();
  return data;
}

/** Retry-After comes as seconds or as a date. The shortest wait when it is missing or unreadable. */
function retryWaitMs(retryAfter: string | null): number {
  const seconds = Number(retryAfter ?? 0);
  const ms = Number.isNaN(seconds) ? Date.parse(retryAfter ?? '') - Date.now() : seconds * 1000;
  return Number.isNaN(ms) ? MIN_RETRY_WAIT_MS : Math.min(Math.max(ms, MIN_RETRY_WAIT_MS), MAX_RETRY_WAIT_MS);
}

/**
 * Spaces request start times by a minimum interval, so bursts stay under an API's rate limit. Each API client
 * holds one, and Nest makes the clients singletons, so every caller and every concurrent request shares it.
 * Work marked `inBackground` (refreshing stale cache entries) only starts when no foreground request is waiting.
 */
export class RequestQueue {
  readonly #foreground: (() => void)[] = [];
  readonly #background: (() => void)[] = [];
  #nextStart = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly minIntervalMs: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    const lane = isInBackground() ? this.#background : this.#foreground;
    const turn = new Promise<void>((start) => lane.push(start));
    this.#pump();
    return turn.then(task);
  }

  /** Starts nothing new for `ms`: for a Retry-After, which tells the whole app to slow down. */
  pauseFor(ms: number): void {
    this.#nextStart = Math.max(this.#nextStart, Date.now() + ms);
  }

  /** Waiting requests, foreground and background: for logs and tests. */
  get size(): number {
    return this.#foreground.length + this.#background.length;
  }

  #pump(): void {
    if (this.#timer !== null || this.size === 0) {
      return;
    }
    const wait = this.#nextStart - Date.now();
    if (wait > 0) {
      // A pause that comes in meanwhile is seen when this fires.
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#pump();
      }, wait);
      return;
    }
    const start = this.#foreground.shift() ?? this.#background.shift();
    this.#nextStart = Date.now() + this.minIntervalMs;
    start?.();
    this.#pump();
  }
}

export function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

export const DAY_MS = 24 * 60 * 60 * 1000;
