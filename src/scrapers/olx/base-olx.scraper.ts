import { HttpScraper, NonRetryableError, NotFoundError } from '../base/scraper.interface.js';
import {
  SearchFilters,
  SearchResult,
  Listing,
  Result,
  createResult,
  createError,
  ListingId,
  OlxDomain,
  DomainConfig,
  ListingDetailsOptions,
} from '../../core/types.js';
import { getDomainConfig } from './domain-config.js';
import { OlxAd, htmlToText, parsePageState } from './page-state.js';

export abstract class BaseOlxScraper extends HttpScraper<SearchFilters, SearchResult> {
  protected readonly domainConfig: DomainConfig;

  constructor(domain: OlxDomain) {
    const domainConfig = getDomainConfig(domain);
    super({
      baseUrl: domainConfig.baseUrl,
      timeout: 30000,
      retries: 3,
      userAgent: 'olx-mcp',
    });
    this.domainConfig = domainConfig;
  }

  validateQuery(query: unknown): query is SearchFilters {
    return typeof query === 'object' && query !== null;
  }

  async scrape(filters: SearchFilters, signal?: AbortSignal): Promise<Result<SearchResult>> {
    try {
      return createResult(await this.performSearch(filters, signal));
    } catch (error) {
      if (error instanceof NotFoundError) {
        return createError(
          `${this.domainConfig.domain} has no such search page. Check that category and location ` +
            `are slugs from an OLX URL (${error.message}).`
        );
      }
      return createError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  protected async performSearch(
    filters: SearchFilters,
    signal?: AbortSignal
  ): Promise<SearchResult> {
    const html = await this.fetchHtml(this.buildSearchUrl(filters), signal);
    const data = parsePageState(html).listing?.listing;
    if (!data?.ads) {
      throw new NonRetryableError(`No search data in the ${this.domainConfig.domain} page.`);
    }

    const currentPage = filters.page ?? 1;
    const totalPages = Math.max(data.totalPages ?? 1, 1);
    // Past the last page OLX redirects to page 1; those are not this page's results.
    const isRequestedPage = (data.pageNumber ?? 0) + 1 === currentPage;
    let ads = isRequestedPage ? data.ads : [];
    // Promoted ads always come first and ignore the sort order, so with an
    // explicit sort they go after the results that honour it.
    if (filters.sortBy && filters.sortBy !== 'relevance') {
      ads = [...ads.filter(ad => !ad.isPromoted), ...ads.filter(ad => ad.isPromoted)];
    }

    return {
      listings: ads.slice(0, filters.limit).map(ad => this.toListing(ad)),
      // totalElements is capped at 1000; visibleElements is the count OLX shows.
      totalCount: data.visibleElements ?? data.totalElements ?? 0,
      currentPage,
      totalPages,
      hasNextPage: currentPage < totalPages,
    };
  }

  protected buildSearchUrl(filters: SearchFilters): string {
    const { searchPath, priceParams, sortParams, pageParam } = this.domainConfig.urlPatterns;
    const url = new URL(
      searchPath(filters.location, filters.query, filters.category),
      this.domainConfig.baseUrl
    );

    if (filters.minPrice) url.searchParams.set(priceParams.min, String(filters.minPrice));
    if (filters.maxPrice) url.searchParams.set(priceParams.max, String(filters.maxPrice));
    if (filters.sortBy && filters.sortBy !== 'relevance') {
      url.searchParams.set('search[order]', sortParams[filters.sortBy]);
    }
    if (filters.page && filters.page > 1) url.searchParams.set(pageParam, String(filters.page));

    return url.toString();
  }

  private toListing(ad: OlxAd): Listing {
    return {
      // The public id is the one in the URL: .../slug-ID<id>.html
      id: (ad.url.match(/ID([A-Za-z0-9]+)\.html/)?.[1] ?? String(ad.id)) as ListingId,
      title: ad.title,
      price: ad.price?.displayValue || undefined,
      location: ad.location?.pathName || undefined,
      imageUrl: ad.photos?.[0],
      url: ad.url,
      publishedAt: ad.createdTime ? new Date(ad.createdTime) : undefined,
    };
  }

  async getListingDetails(
    listingId: ListingId,
    signal?: AbortSignal,
    options: ListingDetailsOptions = {}
  ): Promise<Result<Listing>> {
    try {
      // OLX resolves a listing by the id alone and redirects to its real slug.
      const path = `${this.domainConfig.urlPatterns.listingPath}x-ID${encodeURIComponent(listingId)}.html`;
      const html = await this.fetchHtml(
        new URL(path, this.domainConfig.baseUrl).toString(),
        signal
      );
      const ad = parsePageState(html).ad?.ad;
      if (!ad) throw new NotFoundError('no listing data');

      const { includeImages = true, includeSellerInfo = true } = options;
      return createResult({
        ...this.toListing(ad),
        id: listingId,
        description: ad.description ? htmlToText(ad.description) : undefined,
        imageUrl: includeImages ? ad.photos?.[0] : undefined,
        images: includeImages && ad.photos?.length ? ad.photos : undefined,
        seller:
          includeSellerInfo && ad.user
            ? {
                name: ad.user.name || undefined,
                verified: ad.isBusiness ?? false,
                memberSince: ad.user.created ? new Date(ad.user.created) : undefined,
              }
            : undefined,
      });
    } catch (error) {
      if (error instanceof NotFoundError) {
        return createError(`Listing ${listingId} not found on ${this.domainConfig.domain}.`);
      }
      return createError(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
