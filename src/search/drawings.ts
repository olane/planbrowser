// Drawing numbers appear in title blocks and in consultee comments as things
// like "KMC 23006/002 Rev B" or "25022-KMC-HGN-XX-DR-CH-0101". Indexing them
// lets a citation resolve to the sheet whose title block carries the same
// number, and lets a reader search the way people cite drawings rather than the
// way filenames happen to be spelled.

export interface DrawingNumber {
  raw: string;
  // Letters and digits only, so spacing, case, hyphens and a "Rev B" suffix do
  // not stop a citation matching the sheet's title block.
  key: string;
  offset: number;
}

// A numeric sheet reference ("23006/002") or a coded sheet number
// ("25022-KMC-...-0101"). A word before a numeric reference is deliberately not
// captured: it may be the consultant ("KMC 23006/002") or the title block's own
// label ("SHEET 23006/002"), and keeping it would stop the two matching.
const NUMERIC_SHEET = /\b\d{4,6}\/\d{1,4}(?:\/[A-Z0-9]{1,6})?(?:\s+rev\s*[A-Z0-9]{1,3})?\b/gi;
const CODED_SHEET = /\b\d{4,6}(?:-[A-Z0-9]{1,10}){2,}(?:\s+rev\s*[A-Z0-9]{1,3})?\b/gi;

// "2024/25" and "2011/92/EU" are a financial year and a directive, not sheets.
// A year followed by at most two digits is treated as a date-like reference.
const YEAR_THEN_SHORT = /^(?:19|20)\d{2}\/(\d{1,2})(?:\/|$)/;

// Minimum key length for a loose match, so a short number cannot match half the
// pack by accident.
const MIN_KEY = 6;

export function drawingKey(value: string): string {
  return value
    .replaceAll(/\brev\s*[a-z0-9]{1,3}\b/gi, '')
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]/g, '');
}

// Every drawing number in a document's text, in order of appearance. A coded
// sheet number must contain a letter, which keeps dates such as "2026-01-02"
// out; an all-numeric hyphenated token is a date or an identifier, not a sheet.
export function findDrawingNumbers(text: string): DrawingNumber[] {
  const found: DrawingNumber[] = [];
  for (const re of [NUMERIC_SHEET, CODED_SHEET]) {
    re.lastIndex = 0;
    for (const match of text.matchAll(re)) {
      const raw = match[0];
      if (re === CODED_SHEET && !/[A-Z]/i.test(raw)) {
        continue;
      }
      if (re === NUMERIC_SHEET && YEAR_THEN_SHORT.test(raw)) {
        continue;
      }
      const key = drawingKey(raw);
      if (key.length >= MIN_KEY) {
        found.push({ raw, key, offset: match.index ?? 0 });
      }
    }
  }
  return found.sort((a, b) => a.offset - b.offset);
}

// The comparison is loose in both directions: a citation carrying extra context
// ("KMC 23006/002 Rev B") matches a title block with just "23006/002", and a
// precise sheet number matches a comment that quotes it.
export function matchDrawingNumber(text: string, query: string): DrawingNumber | null {
  const queryKey = drawingKey(query);
  if (queryKey.length < MIN_KEY) {
    return null;
  }
  for (const number of findDrawingNumbers(text)) {
    if (number.key.includes(queryKey) || queryKey.includes(number.key)) {
      return number;
    }
  }
  return null;
}
