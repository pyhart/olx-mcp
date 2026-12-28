import { describe, it, expect, beforeEach, vi } from 'vitest';
import { OlxScraperFactory } from './scraper.factory.js';
import { htmlToText } from './page-state.js';
import type { CategoryId, ListingId, LocationId, SearchFilters } from '../../core/types.js';
import { assertIsError, assertIsSuccess } from '../../../tests/utils/test-helpers.js';

const ad = (id: string, extra = {}) => ({
  id: 1,
  title: `Ad "${id}" \\ ok`,
  url: `https://www.olx.pt/d/anuncio/some-CID9-ID${id}.html`,
  description: 'Line 1<br />\nA &amp; B',
  createdTime: '2026-12-24T20:04:22+00:00',
  isBusiness: true,
  price: { displayValue: '120 €' },
  photos: ['https://img/1', 'https://img/2'],
  location: { pathName: 'Lisboa, Olivais' },
  user: { name: 'Ana', created: '2020-01-28T02:15:44+00:00' },
  ...extra,
});
const html = (state: unknown) =>
  `<script>window.__PRERENDERED_STATE__= ${JSON.stringify(JSON.stringify(state))};window.x="y"</script>`;
const search = (ads: unknown[], extra = {}) =>
  html({
    listing: {
      listing: {
        ads,
        pageNumber: 0,
        totalPages: 3,
        totalElements: 1000,
        visibleElements: 5000,
        ...extra,
      },
    },
  });

describe('OLX scraper over HTTP', () => {
  const fetchMock = vi.fn();
  const factory = new OlxScraperFactory();
  const pt = factory.getScraper('olx.pt');
  const reply = (body: string, status = 200) =>
    fetchMock.mockImplementation(async () => new Response(body, { status }));
  const run = (filters: Partial<SearchFilters> = {}, signal?: AbortSignal) =>
    pt.scrape({ domain: 'olx.pt', query: 'iphone', ...filters }, signal);
  const url = () => decodeURIComponent(fetchMock.mock.calls[0]![0]);

  beforeEach(() => vi.stubGlobal('fetch', fetchMock));

  it('maps search results and pagination', async () => {
    reply(search([ad('A1'), ad('B2')]));
    const result = await run({ limit: 1 });
    assertIsSuccess(result);
    expect(result.data).toEqual({
      listings: [
        {
          id: 'A1',
          title: 'Ad "A1" \\ ok',
          price: '120 €',
          location: 'Lisboa, Olivais',
          imageUrl: 'https://img/1',
          url: 'https://www.olx.pt/d/anuncio/some-CID9-IDA1.html',
          publishedAt: new Date('2026-12-24T20:04:22Z'),
        },
      ],
      totalCount: 5000,
      currentPage: 1,
      totalPages: 3,
      hasNextPage: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('builds the full search URL', async () => {
    reply(search([]));
    await run({
      query: 'test & query!',
      category: 'tech/phones' as CategoryId,
      location: 'lisboa' as LocationId,
      minPrice: 50,
      maxPrice: 500,
      sortBy: 'price-asc',
      page: 2,
    });
    expect(url()).toBe(
      'https://www.olx.pt/tech/phones/lisboa/q-test-query/?search[filter_float_price:from]=50' +
        '&search[filter_float_price:to]=500&search[order]=filter_float_price:asc&page=2'
    );
  });

  it.each([
    ['olx.pl', 'samochód', 'Kraków', 'https://www.olx.pl/krakow/q-samochod/'],
    ['olx.pl', 'telefon', undefined, 'https://www.olx.pl/oferty/q-telefon/'],
    ['olx.ua', 'телефон', undefined, 'https://www.olx.ua/ads/q-телефон/'],
  ] as const)('localises %s URLs for %s', async (domain, query, location, expected) => {
    reply(search([]));
    await factory.getScraper(domain).scrape({ domain, query, location: location as LocationId });
    expect(url()).toBe(expected);
  });

  it('puts promoted ads last only when a sort is requested', async () => {
    reply(search([ad('P', { isPromoted: true }), ad('O')]));
    const ids = async (sortBy: 'relevance' | 'price-asc') => {
      const result = await run({ sortBy });
      assertIsSuccess(result);
      return result.data.listings.map(l => l.id);
    };
    expect(await ids('relevance')).toEqual(['P', 'O']);
    expect(await ids('price-asc')).toEqual(['O', 'P']);
  });

  it('returns nothing when OLX falls back to page 1', async () => {
    reply(search([ad('A1')]));
    const result = await run({ page: 99 });
    assertIsSuccess(result);
    expect(result.data).toMatchObject({ listings: [], currentPage: 99, hasNextPage: false });
  });

  it('gets details with one request by id', async () => {
    reply(html({ ad: { ad: ad('A1') } }));
    const result = await pt.getListingDetails('A1' as ListingId);
    assertIsSuccess(result);
    expect(url()).toBe('https://www.olx.pt/d/anuncio/x-IDA1.html');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.data).toMatchObject({
      id: 'A1',
      description: 'Line 1\nA & B',
      images: ['https://img/1', 'https://img/2'],
      seller: { name: 'Ana', verified: true, memberSince: new Date('2020-01-28T02:15:44Z') },
    });
  });

  it('leaves out images and seller on request', async () => {
    reply(html({ ad: { ad: ad('A1') } }));
    const result = await pt.getListingDetails('A1' as ListingId, undefined, {
      includeImages: false,
      includeSellerInfo: false,
    });
    assertIsSuccess(result);
    expect(result.data.images).toBeUndefined();
    expect(result.data.imageUrl).toBeUndefined();
    expect(result.data.seller).toBeUndefined();
  });

  it.each([404, 403])('does not retry HTTP %i', async status => {
    reply('', status);
    assertIsError(await run());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a missing listing', async () => {
    reply('', 404);
    const result = await pt.getListingDetails('A1' as ListingId);
    assertIsError(result);
    expect(result.error.message).toBe('Listing A1 not found on olx.pt.');
  });

  it('retries server and network errors', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response(search([ad('A1')])));
    assertIsSuccess(await run());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('fails clearly when the page format changes', async () => {
    reply('<html></html>');
    const result = await run();
    assertIsError(result);
    expect(result.error.message).toContain('page format has likely changed');
  });

  it('cancels before and during a request', async () => {
    assertIsError(await run({}, AbortSignal.abort()));
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_, reject) =>
          init.signal.addEventListener('abort', () => reject(new Error('aborted')))
        )
    );
    const controller = new AbortController();
    const pending = run({}, controller.signal);
    controller.abort();
    const result = await pending;
    assertIsError(result);
    expect(result.error.message).toBe('Operation cancelled');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('decodes entities once', () => {
    expect(htmlToText('<p>a</p>&amp;lt; &#39;x&#39;')).toBe("a\n&lt; 'x'");
  });
});
