/**
 * Name / Address / Phone normalisation.
 *
 * Citation consistency is the whole point of the off-page module, and you
 * cannot judge consistency by string equality — "Ste 200" and "Suite 200" are
 * the same place, "(512) 555-0142" and "512.555.0142" are the same phone.
 * Everything here reduces a value to a comparable canonical form.
 */

// ---------------------------------------------------------------------------
// Phone
// ---------------------------------------------------------------------------

/**
 * Reduces a phone number to its 10 significant NANP digits.
 * Returns null for anything that clearly is not a phone number.
 */
export function normalizePhone(input: string | undefined | null): string | null {
  if (!input) return null;
  let digits = input.replace(/\D/g, "");

  // Strip a country code: 1 for NANP, or a leading 00/+ prefix already gone.
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);

  return digits.length === 10 ? digits : null;
}

export function formatPhone(digits: string | null): string | null {
  if (!digits || digits.length !== 10) return digits;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

const PHONE_PATTERN =
  /(?:\+?1[\s.\-]?)?\(?([2-9][0-8][0-9])\)?[\s.\-]?([2-9][0-9]{2})[\s.\-]?([0-9]{4})(?!\d)/g;

/** Finds every plausible US phone number in a blob of text, normalised. */
export function extractPhones(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(PHONE_PATTERN)) {
    const normalized = normalizePhone(match[0]);
    if (normalized) found.add(normalized);
  }
  return [...found];
}

// ---------------------------------------------------------------------------
// Address
// ---------------------------------------------------------------------------

const STREET_ABBREVIATIONS: Record<string, string> = {
  st: "street",
  str: "street",
  ave: "avenue",
  av: "avenue",
  rd: "road",
  blvd: "boulevard",
  dr: "drive",
  ln: "lane",
  ct: "court",
  cir: "circle",
  pl: "place",
  pkwy: "parkway",
  hwy: "highway",
  sq: "square",
  ter: "terrace",
  trl: "trail",
  ste: "suite",
  apt: "apartment",
  bldg: "building",
  fl: "floor",
  n: "north",
  s: "south",
  e: "east",
  w: "west",
  ne: "northeast",
  nw: "northwest",
  se: "southeast",
  sw: "southwest",
};

/** Lowercases, strips punctuation and expands the usual street abbreviations. */
export function normalizeAddress(input: string | undefined | null): string {
  if (!input) return "";
  return input
    .toLowerCase()
    .replace(/[#.,]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => STREET_ABBREVIATIONS[token] ?? token)
    .join(" ");
}

/**
 * Jaccard similarity over normalised address tokens, 0–1.
 *
 * Token overlap beats edit distance here: directories reorder and truncate
 * address parts constantly, but the tokens themselves stay put.
 */
export function addressSimilarity(a: string | undefined, b: string | undefined): number {
  const left = new Set(normalizeAddress(a).split(" ").filter(Boolean));
  const right = new Set(normalizeAddress(b).split(" ").filter(Boolean));
  if (left.size === 0 || right.size === 0) return 0;

  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection++;

  return intersection / (left.size + right.size - intersection);
}

// ---------------------------------------------------------------------------
// Business name
// ---------------------------------------------------------------------------

const LEGAL_SUFFIXES = new Set([
  "llc",
  "l l c",
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "ltd",
  "limited",
  "lp",
  "llp",
  "pllc",
  "pc",
]);

/** Drops legal suffixes and punctuation so "Acme Plumbing, LLC" == "Acme Plumbing". */
export function normalizeBusinessName(input: string | undefined | null): string {
  if (!input) return "";
  return input
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token && !LEGAL_SUFFIXES.has(token))
    .join(" ");
}

export function nameSimilarity(a: string | undefined, b: string | undefined): number {
  const left = new Set(normalizeBusinessName(a).split(" ").filter(Boolean));
  const right = new Set(normalizeBusinessName(b).split(" ").filter(Boolean));
  if (left.size === 0 || right.size === 0) return 0;

  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection++;

  return intersection / Math.max(left.size, right.size);
}

/** Formats the input business address as a single line for display and schema. */
export function formatFullAddress(parts: {
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
}): string {
  return [parts.street, parts.city, [parts.state, parts.postalCode].filter(Boolean).join(" ")]
    .filter((segment) => segment && segment.trim())
    .join(", ");
}
