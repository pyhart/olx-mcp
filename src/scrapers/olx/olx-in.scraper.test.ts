import { describe, it, expect, beforeEach, vi } from 'vitest';
import { OLXINScraper } from './olx-in.scraper.js';
import type { ListingId, SearchFilters } from '../../core/types.js';
import { assertIsError, assertIsSuccess } from '../../../tests/utils/test-helpers.js';

const item = (id: string, extra = {}) => ({
  id,
  title: `Phone {"${id}"}`,
  description: 'Good phone\n',
  created_at: '2026-12-15T18:13:48+05:30',
  user_id: '7',
  price: { value: { display: '₹ 75,000' } },
  images: [{ url: 'https://img/1' }, { url: 'https://img/2' }],
  locations_resolved: {
    ADMIN_LEVEL_1_name: 'Haryana',
    ADMIN_LEVEL_3_name: 'Gurgaon',
    SUBLOCALITY_LEVEL_1_name: 'Sector 14',
  },
  ...extra,
});
const html = (state: unknown) =>
  `<script>window.__APP = {\n props: {"a":1},\n states: ${JSON.stringify(state)},\n x: {}};</script>`;
const search = (params: string, items: ReturnType<typeof item>[], total = 100) => {
  const key = `items#/api/relevance/v4/search#${params}`;
  return html({
    items: {
      collections: { [key]: [...items.map(i => i.id), []] },
      collectionMetadata: { [key]: { total, total_pages: 3 } },
      elements: Object.fromEntries(items.map(i => [i.id, i])),
    },
  });
};
const sitemap = (...slugs: string[]) =>
  slugs.map(slug => `<url><loc>https://www.olx.in/${slug}</loc></url>`).join('');

describe('OLX India scraper', () => {
  const fetchMock = vi.fn();
  let page: string;
  let scraper: OLXINScraper;
  const run = (filters: Partial<SearchFilters> | Record<string, unknown> = {}) =>
    scraper.scrape({ domain: 'olx.in', query: 'iphone', ...filters } as SearchFilters);
  const lastUrl = () => fetchMock.mock.calls.at(-1)![0];

  beforeEach(() => {
    scraper = new OLXINScraper();
    fetchMock.mockReset().mockImplementation(async (url: string) => {
      if (url.endsWith('/locations.xml')) {
        return new Response(sitemap('delhi_g5000001', 'delhi_g2001152', 'delhi_g4058659'));
      }
      if (url.endsWith('/categories.xml')) return new Response(sitemap('mobile-phones_c1453'));
      return new Response(page);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  it('maps search results', async () => {
    page = search('location=1000001&query=iphone', [item('11')]);
    const result = await run();
    assertIsSuccess(result);
    expect(lastUrl()).toBe('https://www.olx.in/india_g1000001/q-iphone');
    expect(result.data).toEqual({
      listings: [
        {
          id: '11',
          title: 'Phone {"11"}',
          price: '₹ 75,000',
          location: 'Sector 14, Gurgaon, Haryana',
          imageUrl: 'https://img/1',
          url: 'https://www.olx.in/item/iid-11',
          publishedAt: new Date('2026-12-15T12:43:48Z'),
        },
      ],
      totalCount: 100,
      currentPage: 1,
      totalPages: 3,
      hasNextPage: true,
    });
  });

  it('resolves names to ids, builds filters and puts promoted ads last', async () => {
    page = search('category=1453&location=4058659&page=1', [item('1', { package: {} }), item('2')]);
    const result = await run({
      location: 'New Delhi',
      category: 'mobile-phones',
      minPrice: 100,
      maxPrice: 500,
      sortBy: 'price-asc',
      page: 2,
    });
    assertIsSuccess(result);
    expect(lastUrl()).toBe(
      'https://www.olx.in/delhi_g4058659/mobile-phones_c1453/q-iphone' +
        '?filter=price_between_100_to_500&sorting=asc-price&page=2'
    );
    expect(result.data.listings.map(l => l.id)).toEqual(['2', '1']);
  });

  it('drops suggestions when nothing matches and page 1 served past the end', async () => {
    page = search('location=1000001', [item('1')], 0);
    const none = await run();
    assertIsSuccess(none);
    expect(none.data.listings).toEqual([]);

    page = search('location=1000001', [item('1')]);
    const past = await run({ page: 99 });
    assertIsSuccess(past);
    expect(past.data.listings).toEqual([]);
  });

  it('rejects unknown places, ignored filters and non-Latin text', async () => {
    const unknown = await run({ location: 'atlantis' });
    assertIsError(unknown);
    expect(unknown.error.message).toContain('Unknown olx.in location "atlantis"');

    page = search('location=1000001', [item('1')]);
    const ignored = await run({ category: 'gone_c9' });
    assertIsError(ignored);
    expect(ignored.error.message).toContain('did not accept the category');

    const hindi = await run({ query: 'मोबाइल' });
    assertIsError(hindi);
    expect(hindi.error.message).toContain('Latin');
  });

  it('gets details and reports a missing listing', async () => {
    page = html({
      items: { elements: { '11': item('11') } },
      users: { elements: { '7': { name: 'Asha', created_at: '2026-02-12T00:51:39Z' } } },
    });
    const result = await scraper.getListingDetails('11' as ListingId);
    assertIsSuccess(result);
    expect(lastUrl()).toBe('https://www.olx.in/item/iid-11');
    expect(result.data).toMatchObject({
      description: 'Good phone',
      images: ['https://img/1', 'https://img/2'],
      seller: { name: 'Asha', verified: false, memberSince: new Date('2026-02-12T00:51:39Z') },
    });

    const missing = await scraper.getListingDetails('12' as ListingId);
    assertIsError(missing);
    expect(missing.error.message).toBe('Listing 12 not found on olx.in.');
  });

  it('fails clearly when the page format changes', async () => {
    page = '<html></html>';
    const result = await run();
    assertIsError(result);
    expect(result.error.message).toContain('page format has likely changed');
  });
});
