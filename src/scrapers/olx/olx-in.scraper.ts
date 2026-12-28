import { NonRetryableError, NotFoundError } from '../base/scraper.interface.js';
import {
  Listing,
  ListingDetailsOptions,
  ListingId,
  Result,
  SearchFilters,
  SearchResult,
  createError,
  createResult,
} from '../../core/types.js';
import { BaseOlxScraper } from './base-olx.scraper.js';

/** The parts of olx.in's embedded item object that this server reads. */
interface IndiaItem {
  readonly id: string;
  readonly title: string;
  readonly description?: string | null;
  readonly created_at?: string | null;
  readonly user_id?: string;
  /** Present only on promoted ads in search results. */
  readonly package?: unknown;
  readonly price?: { readonly value?: { readonly display?: string | null } | null } | null;
  readonly images?: ReadonlyArray<{ readonly url: string }> | null;
  readonly locations_resolved?: Readonly<Record<string, string>> | null;
  readonly metadata?: {
    readonly locations?: ReadonlyArray<{
      readonly tree?: ReadonlyArray<{ readonly name: string; readonly type: string }>;
    }>;
  } | null;
}

interface IndiaUser {
  readonly name?: string | null;
  readonly created_at?: string | null;
  readonly is_business?: boolean | null;
}

interface IndiaState {
  readonly items?: {
    readonly collections?: Readonly<Record<string, readonly unknown[]>>;
    readonly collectionMetadata?: Readonly<
      Record<string, { readonly total?: number; readonly total_pages?: number }>
    >;
    readonly elements?: Readonly<Record<string, IndiaItem>>;
  };
  readonly users?: { readonly elements?: Readonly<Record<string, IndiaUser>> };
}

const INDIA = 'india_g1000001';

/** Common names that differ from the ones olx.in uses. */
const LOCATION_ALIASES: Readonly<Record<string, string>> = {
  'new-delhi': 'delhi',
  gurugram: 'gurgaon',
  bangalore: 'bengaluru',
  bombay: 'mumbai',
  calcutta: 'kolkata',
  madras: 'chennai',
  mysore: 'mysuru',
  trivandrum: 'thiruvananthapuram',
  cochin: 'kochi',
  vizag: 'visakhapatnam',
  prayagraj: 'allahabad',
  uttarakhand: 'uttaranchal',
  puducherry: 'pondicherry',
};

const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, ' ')
    .trim()
    .replace(/[\s-]+/g, '-');

/** Reads the object literal after "states:" in window.__APP = { props: ..., states: {...} }. */
const parseIndiaState = (html: string): IndiaState => {
  const app = html.indexOf('window.__APP');
  const label = app < 0 ? -1 : html.indexOf('states: {', app);
  const start = label < 0 ? -1 : html.indexOf('{', label);
  let depth = 0;
  let inString = false;
  for (let i = start; start >= 0 && i < html.length; i++) {
    const char = html[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        break;
      }
    }
  }
  throw new NonRetryableError('OLX page data not found. The page format has likely changed.');
};

/**
 * OLX India runs on a different platform from the European sites: other URLs,
 * other embedded data, and numeric ids for locations and categories.
 */
export class OLXINScraper extends BaseOlxScraper {
  private readonly sitemaps = new Map<string, Promise<Map<string, string>>>();

  constructor() {
    super('olx.in');
  }

  protected override async performSearch(
    filters: SearchFilters,
    signal?: AbortSignal
  ): Promise<SearchResult> {
    const query = filters.query ? slugify(filters.query) : '';
    if (filters.query && !/^[a-z0-9_-]+$/.test(query)) {
      throw new NonRetryableError('olx.in only supports search text in Latin letters and digits.');
    }
    const [location, category] = await Promise.all([
      filters.location ? this.resolve('location', filters.location, signal) : INDIA,
      filters.category ? this.resolve('category', filters.category, signal) : undefined,
    ]);

    const path = [location, category, query && `q-${query}`].filter(Boolean).join('/');
    const url = new URL(`/${path}`, this.domainConfig.baseUrl);
    const { minPrice: min, maxPrice: max } = filters;
    if (min && max) url.searchParams.set('filter', `price_between_${min}_to_${max}`);
    else if (min) url.searchParams.set('filter', `price_min_${min}`);
    else if (max) url.searchParams.set('filter', `price_max_${max}`);
    if (filters.sortBy && filters.sortBy !== 'relevance') {
      url.searchParams.set('sorting', this.domainConfig.urlPatterns.sortParams[filters.sortBy]);
    }
    const currentPage = filters.page ?? 1;
    if (currentPage > 1) url.searchParams.set('page', String(currentPage));

    const { items } = parseIndiaState(await this.fetchHtml(url.toString(), signal));
    const [key, ids] =
      Object.entries(items?.collections ?? {}).find(([k]) => k.includes('/search#')) ?? [];
    if (!key || !ids) throw new NonRetryableError('No search data in the olx.in page.');

    // The key records the search OLX ran. It drops filters it does not know
    // and shows page 1 past the last page, so check both.
    const applied = new URLSearchParams(key.slice(key.indexOf('#', key.indexOf('/search')) + 1));
    for (const [name, slug] of [
      ['location', location],
      ['category', category],
    ] as const) {
      if (slug && applied.get(name) !== slug.match(/\d+$/)?.[0]) {
        throw new NonRetryableError(`olx.in did not accept the ${name} "${slug}".`);
      }
    }

    const metadata = items?.collectionMetadata?.[key];
    const totalCount = metadata?.total ?? 0;
    const totalPages = Math.max(metadata?.total_pages ?? 1, 1);
    // With no matches OLX fills the page with unrelated suggestions.
    const hasResults = totalCount > 0 && Number(applied.get('page') ?? 0) + 1 === currentPage;
    let ads = (hasResults ? ids : [])
      .map(id => items?.elements?.[String(id)])
      .filter((item): item is IndiaItem => item !== undefined);
    if (filters.sortBy && filters.sortBy !== 'relevance') {
      ads = [...ads.filter(ad => !ad.package), ...ads.filter(ad => ad.package)];
    }

    return {
      listings: ads.slice(0, filters.limit).map(ad => this.toIndiaListing(ad)),
      totalCount,
      currentPage,
      totalPages,
      hasNextPage: currentPage < totalPages,
    };
  }

  override async getListingDetails(
    listingId: ListingId,
    signal?: AbortSignal,
    options: ListingDetailsOptions = {}
  ): Promise<Result<Listing>> {
    try {
      const state = parseIndiaState(await this.fetchHtml(this.listingUrl(listingId), signal));
      // An unknown id redirects to a search page, which lacks the item.
      const item = state.items?.elements?.[listingId];
      if (!item) throw new NotFoundError('no listing data');

      const { includeImages = true, includeSellerInfo = true } = options;
      const images = item.images?.map(image => image.url) ?? [];
      const user = state.users?.elements?.[item.user_id ?? ''];
      return createResult({
        ...this.toIndiaListing(item),
        description: item.description?.trim() || undefined,
        imageUrl: includeImages ? images[0] : undefined,
        images: includeImages && images.length ? images : undefined,
        seller:
          includeSellerInfo && user
            ? {
                name: user.name || undefined,
                verified: user.is_business ?? false,
                memberSince: user.created_at ? new Date(user.created_at) : undefined,
              }
            : undefined,
      });
    } catch (error) {
      if (error instanceof NotFoundError) {
        return createError(`Listing ${listingId} not found on olx.in.`);
      }
      return createError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private listingUrl(id: string): string {
    return `${this.domainConfig.baseUrl}${this.domainConfig.urlPatterns.listingPath}${encodeURIComponent(id)}`;
  }

  private toIndiaListing(item: IndiaItem): Listing {
    const resolved = item.locations_resolved;
    const place = resolved
      ? [
          resolved['SUBLOCALITY_LEVEL_1_name'],
          resolved['ADMIN_LEVEL_3_name'],
          resolved['ADMIN_LEVEL_1_name'],
        ]
      : (item.metadata?.locations?.[0]?.tree ?? [])
          .filter(node => node.type !== 'COUNTRY')
          .map(node => node.name);
    return {
      id: String(item.id) as ListingId,
      title: item.title,
      price: item.price?.value?.display || undefined,
      location:
        place
          .map(name => name?.trim())
          .filter(Boolean)
          .join(', ') || undefined,
      imageUrl: item.images?.[0]?.url,
      url: this.listingUrl(item.id),
      publishedAt: item.created_at ? new Date(item.created_at) : undefined,
    };
  }

  /** Turns a name such as "Navi Mumbai" into the slug with id olx.in needs. */
  private async resolve(
    kind: 'location' | 'category',
    value: string,
    signal?: AbortSignal
  ): Promise<string> {
    const slug = slugify(value);
    if ((kind === 'location' ? /^[a-z0-9-]+_g\d+$/ : /^[a-z0-9-]+_c\d+$/).test(slug)) return slug;
    if (kind === 'location' && slug === 'india') return INDIA;

    const names = await this.loadSitemap(kind === 'location' ? 'locations' : 'categories', signal);
    const match = names.get(kind === 'location' ? (LOCATION_ALIASES[slug] ?? slug) : slug);
    if (!match) {
      const example = kind === 'location' ? 'mumbai_g4058997' : 'mobile-phones_c1453';
      throw new NonRetryableError(
        `Unknown olx.in ${kind} "${value}". Use the part of an olx.in URL that looks like "${example}".`
      );
    }
    return match;
  }

  /** OLX's public sitemap, fetched once and mapped from name to slug with id. */
  private async loadSitemap(name: string, signal?: AbortSignal): Promise<Map<string, string>> {
    const cached = this.sitemaps.get(name);
    if (cached) return cached;

    const xml = await this.fetchHtml(`${this.domainConfig.baseUrl}/${name}.xml`, signal);
    // City ids start with 4 and state ids with 2. Neighbourhood names repeat
    // across cities, so a city wins over a state, and both over the rest.
    const rank = (slug: string) => (/_g4\d{6}$/.test(slug) ? 0 : /_g2\d{6}$/.test(slug) ? 1 : 2);
    const slugs = [...xml.matchAll(/<loc>https:\/\/www\.olx\.in\/([a-z0-9-]+_[gc]\d+)<\/loc>/g)]
      .map(match => match[1]!)
      .sort((a, b) => rank(a) - rank(b));
    if (!slugs.length) throw new NonRetryableError(`The olx.in ${name} list could not be read.`);

    const names = new Map<string, string>();
    for (const slug of slugs) {
      const key = slug.replace(/_[gc]\d+$/, '');
      if (!names.has(key)) names.set(key, slug);
    }
    this.sitemaps.set(name, Promise.resolve(names));
    return names;
  }
}
