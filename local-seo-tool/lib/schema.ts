import type { BusinessInput } from "./types";
import { formatPhone, normalizePhone } from "./nap";

/**
 * JSON-LD is built here, deterministically, rather than asked for from the
 * model.
 *
 * Structured data is code: a hallucinated property name or a stray trailing
 * comma means Google discards the whole block silently. A template that can
 * only emit valid output is strictly better than a generated one that is
 * usually valid. The model still contributes — it suggests serviceTypes,
 * areaServed and the description — but those land in string fields where a
 * mistake is a wording problem, not a parse error.
 */

/** Maps a plain-English category onto the closest schema.org type. */
const CATEGORY_TO_TYPE: Record<string, string> = {
  plumber: "Plumber",
  plumbing: "Plumber",
  electrician: "Electrician",
  electrical: "Electrician",
  hvac: "HVACBusiness",
  "air conditioning": "HVACBusiness",
  heating: "HVACBusiness",
  roofer: "RoofingContractor",
  roofing: "RoofingContractor",
  contractor: "GeneralContractor",
  construction: "GeneralContractor",
  landscaping: "LandscapingBusiness",
  locksmith: "Locksmith",
  "pest control": "PestControlService",
  cleaning: "HousePainterOrCleaningService",
  "house cleaning": "HousePainterOrCleaningService",
  moving: "MovingCompany",
  movers: "MovingCompany",
  dentist: "Dentist",
  dental: "Dentist",
  doctor: "Physician",
  medical: "MedicalBusiness",
  chiropractor: "Chiropractic",
  veterinarian: "VeterinaryCare",
  vet: "VeterinaryCare",
  lawyer: "Attorney",
  attorney: "Attorney",
  legal: "LegalService",
  accountant: "AccountingService",
  restaurant: "Restaurant",
  cafe: "CafeOrCoffeeShop",
  bakery: "Bakery",
  bar: "BarOrPub",
  salon: "BeautySalon",
  barber: "HairSalon",
  spa: "DaySpa",
  gym: "ExerciseGym",
  "auto repair": "AutoRepair",
  mechanic: "AutoRepair",
  "real estate": "RealEstateAgent",
  insurance: "InsuranceAgency",
  photographer: "Photograph",
  florist: "Florist",
};

export function schemaTypeFor(category: string | undefined, keyword: string): string {
  const haystack = `${category ?? ""} ${keyword}`.toLowerCase();
  for (const [needle, type] of Object.entries(CATEGORY_TO_TYPE)) {
    if (haystack.includes(needle)) return type;
  }
  return "LocalBusiness";
}

/**
 * Parses free-text hours into schema.org openingHoursSpecification.
 * Accepts the common "Mo-Fr 08:00-18:00, Sa 09:00-13:00" shorthand and
 * returns null for anything it cannot parse confidently — a wrong hours block
 * is worse than none.
 */
const DAY_MAP: Record<string, string> = {
  mo: "Monday",
  mon: "Monday",
  monday: "Monday",
  tu: "Tuesday",
  tue: "Tuesday",
  tuesday: "Tuesday",
  we: "Wednesday",
  wed: "Wednesday",
  wednesday: "Wednesday",
  th: "Thursday",
  thu: "Thursday",
  thursday: "Thursday",
  fr: "Friday",
  fri: "Friday",
  friday: "Friday",
  sa: "Saturday",
  sat: "Saturday",
  saturday: "Saturday",
  su: "Sunday",
  sun: "Sunday",
  sunday: "Sunday",
};

const DAY_ORDER = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

interface OpeningHours {
  "@type": "OpeningHoursSpecification";
  dayOfWeek: string[];
  opens: string;
  closes: string;
}

export function parseHours(input: string | undefined): OpeningHours[] | null {
  if (!input?.trim()) return null;

  if (/24\s*\/?\s*7|24 hours|always open/i.test(input)) {
    return [
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: DAY_ORDER,
        opens: "00:00",
        closes: "23:59",
      },
    ];
  }

  const specs: OpeningHours[] = [];

  for (const segment of input.split(/[,;]/)) {
    const match = segment
      .trim()
      .match(/^([a-z]+)(?:\s*-\s*([a-z]+))?\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/i);
    if (!match) continue;

    const start = DAY_MAP[match[1].toLowerCase()];
    const end = match[2] ? DAY_MAP[match[2].toLowerCase()] : undefined;
    if (!start) continue;

    let days: string[];
    if (end) {
      const from = DAY_ORDER.indexOf(start);
      const to = DAY_ORDER.indexOf(end);
      if (from === -1 || to === -1) continue;
      days =
        from <= to
          ? DAY_ORDER.slice(from, to + 1)
          : [...DAY_ORDER.slice(from), ...DAY_ORDER.slice(0, to + 1)];
    } else {
      days = [start];
    }

    specs.push({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: days,
      opens: match[3].padStart(5, "0"),
      closes: match[4].padStart(5, "0"),
    });
  }

  return specs.length > 0 ? specs : null;
}

export interface SchemaOptions {
  business: BusinessInput;
  serviceTypes?: string[];
  description?: string;
  areaServed?: string[];
}

/** Returns a pretty-printed <script type="application/ld+json"> block. */
export function buildLocalBusinessSchema({
  business,
  serviceTypes,
  description,
  areaServed,
}: SchemaOptions): string {
  const phone = normalizePhone(business.phone);
  const type = schemaTypeFor(business.category, business.keyword);
  const hours = parseHours(business.hours);
  const url = business.website
    ? /^https?:\/\//i.test(business.website)
      ? business.website
      : `https://${business.website}`
    : undefined;

  const node: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": type,
    "@id": url ? `${url.replace(/\/$/, "")}/#localbusiness` : undefined,
    name: business.name,
    description,
    url,
    telephone: phone ? formatPhone(phone) : business.phone,
    address: {
      "@type": "PostalAddress",
      streetAddress: business.street,
      addressLocality: business.city,
      addressRegion: business.state,
      postalCode: business.postalCode,
      addressCountry: business.country ?? "US",
    },
    areaServed: (areaServed?.length ? areaServed : [business.city])
      .filter(Boolean)
      .map((name) => ({ "@type": "City", name })),
    openingHoursSpecification: hours ?? undefined,
    priceRange: "$$",
  };

  const services = serviceTypes?.length ? serviceTypes : business.services;
  if (services?.length) {
    node.hasOfferCatalog = {
      "@type": "OfferCatalog",
      name: `${business.name} services`,
      itemListElement: services.map((service) => ({
        "@type": "Offer",
        itemOffered: { "@type": "Service", name: service },
      })),
    };
  }

  const json = JSON.stringify(stripEmpty(node), null, 2);
  return `<script type="application/ld+json">\n${json}\n</script>`;
}

/** Removes undefined, null, empty strings, empty arrays and empty objects. */
function stripEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    const cleaned = value.map(stripEmpty).filter((item) => item !== undefined);
    return cleaned.length > 0 ? cleaned : undefined;
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([key, child]) => [key, stripEmpty(child)] as const)
      .filter(([, child]) => child !== undefined);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }

  if (typeof value === "string" && value.trim() === "") return undefined;
  return value ?? undefined;
}
