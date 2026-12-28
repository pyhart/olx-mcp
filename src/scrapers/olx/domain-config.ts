import { DomainConfig, OlxDomain } from '../../core/types.js';

/** Ordered replacements folding a language's diacritics down to ASCII. */
type DiacriticFolding = ReadonlyArray<readonly [RegExp, string]>;

const POLISH_FOLDING: DiacriticFolding = [
  [/ą/g, 'a'],
  [/ć/g, 'c'],
  [/ę/g, 'e'],
  [/ł/g, 'l'],
  [/ń/g, 'n'],
  [/ó/g, 'o'],
  [/ś/g, 's'],
  [/ź/g, 'z'],
  [/ż/g, 'z'],
];

const ROMANIAN_FOLDING: DiacriticFolding = [
  [/ă/g, 'a'],
  [/â/g, 'a'],
  [/î/g, 'i'],
  [/ș/g, 's'],
  [/ț/g, 't'],
];

const fold = (value: string, folding: DiacriticFolding): string =>
  folding.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);

/**
 * Folding runs before punctuation is dropped, otherwise the strip would delete
 * the accented characters outright and the folding would never apply.
 *
 * Letters outside the ASCII range that no folding table covers — Cyrillic on
 * olx.ua and olx.bg — are percent-encoded rather than removed. Deleting them
 * produced an empty "q-" slug, and OLX answers that with its unfiltered
 * all-ads page, so every Cyrillic search silently returned arbitrary listings.
 */
const slugifyQuery = (query: string, folding: DiacriticFolding): string => {
  const slug = fold(query.toLowerCase(), folding)
    // Keep letters and digits of any script; drop punctuation only.
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return /^[a-z0-9-]*$/.test(slug) ? slug : encodeURIComponent(slug);
};

const slugifyLocation = (location: string, folding: DiacriticFolding): string =>
  fold(location.toLowerCase().replace(/\s+/g, '-'), folding);

/**
 * OLX addresses searches as /<category>/<location>/q-<query>/, each part
 * optional. With neither category nor location the path starts at
 * listingPath, the domain's "all ads" page. A category may be nested
 * ("electronics/phones"), so its slashes are kept.
 */
const buildSearchPath =
  (listingPath: string, folding: DiacriticFolding = []) =>
  (location?: string, query?: string, category?: string): string => {
    const parts = [
      ...(category ?? '').split('/').filter(Boolean),
      ...(location ? [slugifyLocation(location, folding)] : []),
    ].map(encodeURIComponent);
    const base = parts.length > 0 ? `/${parts.join('/')}/` : listingPath;
    return query ? `${base}q-${slugifyQuery(query, folding)}/` : base;
  };

/** Identical on every domain observed so far. */
const COMMON_URL_PARAMS = {
  priceParams: {
    min: 'search[filter_float_price:from]',
    max: 'search[filter_float_price:to]',
  },
  sortParams: {
    date: 'created_at:desc',
    'price-asc': 'filter_float_price:asc',
    'price-desc': 'filter_float_price:desc',
  },
  pageParam: 'page',
} as const;

export const OLX_DOMAIN_CONFIGS: Record<OlxDomain, DomainConfig> = {
  'olx.pt': {
    domain: 'olx.pt',
    baseUrl: 'https://www.olx.pt',
    currency: 'EUR',
    language: 'pt',
    urlPatterns: {
      listingPath: '/d/anuncio/',
      searchPath: buildSearchPath('/ads/'),
      ...COMMON_URL_PARAMS,
    },
  },

  'olx.pl': {
    domain: 'olx.pl',
    baseUrl: 'https://www.olx.pl',
    currency: 'PLN',
    language: 'pl',
    urlPatterns: {
      listingPath: '/d/oferta/',
      searchPath: buildSearchPath('/oferty/', POLISH_FOLDING),
      ...COMMON_URL_PARAMS,
    },
  },

  'olx.bg': {
    domain: 'olx.bg',
    baseUrl: 'https://www.olx.bg',
    currency: 'BGN',
    language: 'bg',
    urlPatterns: {
      listingPath: '/d/ad/',
      searchPath: buildSearchPath('/ads/'),
      ...COMMON_URL_PARAMS,
    },
  },

  'olx.ro': {
    domain: 'olx.ro',
    baseUrl: 'https://www.olx.ro',
    currency: 'RON',
    language: 'ro',
    urlPatterns: {
      listingPath: '/d/oferta/',
      searchPath: buildSearchPath('/ads/', ROMANIAN_FOLDING),
      ...COMMON_URL_PARAMS,
    },
  },

  'olx.ua': {
    domain: 'olx.ua',
    baseUrl: 'https://www.olx.ua',
    currency: 'UAH',
    language: 'uk',
    urlPatterns: {
      listingPath: '/d/uk/obyavlenie/',
      searchPath: buildSearchPath('/ads/'),
      ...COMMON_URL_PARAMS,
    },
  },

  // A different platform; OLXINScraper builds its search URLs.
  'olx.in': {
    domain: 'olx.in',
    baseUrl: 'https://www.olx.in',
    currency: 'INR',
    language: 'en',
    urlPatterns: {
      ...COMMON_URL_PARAMS,
      listingPath: '/item/iid-',
      searchPath: buildSearchPath('/'),
      sortParams: {
        date: 'desc-creation',
        'price-asc': 'asc-price',
        'price-desc': 'desc-price',
      },
    },
  },
};

export const getDomainConfig = (domain: OlxDomain): DomainConfig => {
  const config = OLX_DOMAIN_CONFIGS[domain];
  if (!config) {
    throw new Error(`Unsupported OLX domain: ${domain}`);
  }
  return config;
};

export const getSupportedDomains = (): OlxDomain[] => {
  return Object.keys(OLX_DOMAIN_CONFIGS) as OlxDomain[];
};

export const isDomainSupported = (domain: string): domain is OlxDomain => {
  return domain in OLX_DOMAIN_CONFIGS;
};
