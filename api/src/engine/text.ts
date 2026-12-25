/** Letters Unicode doesn't take apart into a plain letter and an accent, though people type them plain all the same. */
const PLAIN_LETTERS: Record<string, string> = {
  ł: 'l',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ı: 'i',
};

/** Lowercase, without accents: "Beyoncé" → "beyonce", "Sokół" → "sokol". */
export function withoutAccents(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      // Accents, and the invisible mark that makes "❤" an emoji.
      .replace(/[\u0300-\u036f\ufe0f]/g, '')
      .replace(/\p{L}/gu, (letter) => PLAIN_LETTERS[letter] ?? letter)
      .normalize('NFC')
  );
}

/**
 * The words of an accent-free text, so two spellings of a name compare equal: no punctuation, "&" read as "and", `$`
 * kept as a letter ("a$ap"). Latin letters are enough where there are any ("빅뱅 (bigbang)" → "bigbang"); other names
 * keep their own script, or their symbols ("!!!") when that is all they have. Left empty, they would all be the same.
 */
export function wordsOf(text: string): string {
  const spelledOut = text.replace(/&/g, ' and ');
  const latin = spelledOut.replace(/[^a-z0-9$]+/g, ' ').trim();
  if (/[a-z]/.test(latin)) {
    return latin;
  }
  return spelledOut.replace(/[^\p{L}\p{M}\p{N}$]+/gu, ' ').trim() || text.trim();
}
