/** 2_820_000 → "47 min", 5_520_000 → "1 h 32 min", 0 → "–" (no durations known). */
export function formatPlaytime(ms: number): string {
  if (ms <= 0) {
    return '–';
  }
  const totalMinutes = Math.round(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}

/** 185_000 → "3:05". */
export function formatTrackLength(ms: number): string {
  if (ms <= 0) {
    return '';
  }
  const totalSeconds = Math.round(ms / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}
const COMPACT_UNITS = [
  { suffix: 'B', value: 1_000_000_000 },
  { suffix: 'M', value: 1_000_000 },
  { suffix: 'k', value: 1_000 },
];

const COMPACT_MULTIPLIERS = new Map([
  ['k', 1_000],
  ['m', 1_000_000],
  ['b', 1_000_000_000],
]);

/** The part of a unit from which a number is shown in it: any less rounds to 999 of the unit before. */
const UNIT_FROM = 0.9995;

/** 950 → "950", 50_000 → "50k", 999_500 → "1M", 1_250_000 → "1.3M". */
export function formatCompact(value: number): string {
  const unit = COMPACT_UNITS.find((item) => Math.abs(value) >= item.value * UNIT_FROM);
  if (!unit) {
    return String(Math.round(value));
  }
  const scaled = value / unit.value;
  return `${scaled >= 10 ? Math.round(scaled) : Math.round(scaled * 10) / 10}${unit.suffix}`;
}

/** Commas that separate thousands, as in "1,000" and "12,500,000". Any other comma is a decimal one, as in "1,5k". */
const THOUSANDS = /^[1-9]\d{0,2}(?:,\d{3})+(?![\d,])/;

/** "50k", "1.2m", "1,2m", "1,000", "2 500 000" → numbers; anything else → null. */
export function parseCompact(text: string): number | null {
  const compact = text.trim().replace(/[\s_](?=\d)/g, '');
  const plain = THOUSANDS.test(compact) ? compact.replaceAll(',', '') : compact.replace(',', '.');
  const match = /^(\d+(?:\.\d+)?)\s*([kmb])?$/i.exec(plain);
  if (!match) {
    return null;
  }
  const multiplier = COMPACT_MULTIPLIERS.get((match[2] ?? '').toLowerCase()) ?? 1;
  return Math.round(Number(match[1]) * multiplier);
}
