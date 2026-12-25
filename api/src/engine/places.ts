import { withoutAccents } from './text.js';

/**
 * How Last.fm listeners tag music by where it is from ("irish hip hop", "polish rap", "uk garage"), by ISO 3166-1
 * alpha-2 code, the most used word first. Countries missing here are only found through MusicBrainz.
 */
export const DEMONYMS: Record<string, readonly string[]> = {
  AR: ['argentine', 'argentinian'],
  AT: ['austrian'],
  AU: ['australian', 'aussie'],
  BE: ['belgian'],
  BG: ['bulgarian'],
  BR: ['brazilian'],
  BY: ['belarusian'],
  CA: ['canadian'],
  CH: ['swiss'],
  CL: ['chilean'],
  CN: ['chinese'],
  CO: ['colombian'],
  CU: ['cuban'],
  CZ: ['czech'],
  DE: ['german'],
  DK: ['danish'],
  DZ: ['algerian'],
  EE: ['estonian'],
  EG: ['egyptian'],
  ES: ['spanish'],
  FI: ['finnish'],
  FR: ['french'],
  GB: ['uk', 'british'],
  GH: ['ghanaian'],
  GR: ['greek'],
  HR: ['croatian'],
  HU: ['hungarian'],
  ID: ['indonesian'],
  IE: ['irish'],
  IL: ['israeli'],
  IN: ['indian'],
  IR: ['iranian', 'persian'],
  IS: ['icelandic'],
  IT: ['italian'],
  JM: ['jamaican'],
  JP: ['japanese'],
  KE: ['kenyan'],
  KR: ['korean'],
  LB: ['lebanese'],
  LT: ['lithuanian'],
  LV: ['latvian'],
  MA: ['moroccan'],
  MX: ['mexican'],
  MY: ['malaysian'],
  NG: ['nigerian'],
  NL: ['dutch'],
  NO: ['norwegian'],
  NZ: ['new zealand', 'nz'],
  PE: ['peruvian'],
  PH: ['filipino'],
  PK: ['pakistani'],
  PL: ['polish'],
  PR: ['puerto rican'],
  PT: ['portuguese'],
  RO: ['romanian'],
  RS: ['serbian'],
  RU: ['russian'],
  SE: ['swedish'],
  SG: ['singaporean'],
  SI: ['slovenian'],
  SK: ['slovak'],
  SN: ['senegalese'],
  TH: ['thai'],
  TN: ['tunisian'],
  TR: ['turkish'],
  TW: ['taiwanese'],
  UA: ['ukrainian'],
  US: ['american', 'us'],
  VE: ['venezuelan'],
  VN: ['vietnamese'],
  ZA: ['south african'],
};

/** Other words for these countries, besides their English names. */
const ALSO_CALLED: Record<string, readonly string[]> = {
  CZ: ['czech republic'],
  GB: ['england', 'english', 'scotland', 'scottish', 'wales', 'welsh'],
  KR: ['korea'],
  PL: ['polska', 'polski', 'polskie'],
  TR: ['turkey'],
  US: ['usa'],
};

/** Not countries. Scenes named after a place ("detroit techno", "dirty south") are genres and don't belong here. */
const OTHER_PLACES = new Set([
  'african',
  'european',
  'atlanta',
  'brooklyn',
  'chicago',
  'detroit',
  'dublin',
  'florida',
  'london',
  'los angeles',
  'louisiana',
  'miami',
  'new york',
  'north carolina',
  'philly',
  'virginia',
]);

const ENGLISH_NAMES = new Intl.DisplayNames(['en'], { type: 'region' });

const COUNTRY_BY_NAME = new Map(
  Object.entries(DEMONYMS).flatMap(([country, demonyms]) =>
    [...demonyms, ENGLISH_NAMES.of(country) ?? country, ...(ALSO_CALLED[country] ?? [])].map(
      (name): [string, string] => [withoutAccents(name), country],
    ),
  ),
);

/** The country a tag names: "polish", "Poland" and "polskie" → PL. Null for any other tag, "polish rap" included. */
export function countryNamed(tag: string): string | null {
  return COUNTRY_BY_NAME.get(withoutAccents(tag).trim()) ?? null;
}

/** Whether a tag says where music is from rather than how it sounds. */
export function isPlace(tag: string): boolean {
  return OTHER_PLACES.has(tag) || countryNamed(tag) !== null;
}
