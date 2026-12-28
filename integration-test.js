#!/usr/bin/env node

/** Live check: drives the built server over stdio against all six OLX domains. */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const start = Date.now();
const client = new Client({ name: 'integration-test', version: '1.0.0' });
await client.connect(
  new StdioClientTransport({ command: process.execPath, args: ['bin/olx-mcp-wrapper.js'] })
);
console.log(`startup ${Date.now() - start}ms`);

const call = async (name, args) => {
  const t = Date.now();
  const result = await client.callTool({ name, arguments: args });
  return { data: JSON.parse(result.content[0].text), ms: Date.now() - t };
};

let failed = false;
const check = async (label, fn) => {
  try {
    console.log(`ok   ${label}: ${await fn()}`);
  } catch (error) {
    failed = true;
    console.log(`FAIL ${label}: ${error.message}`);
  }
};

const queries = {
  'olx.pt': 'telemóvel',
  'olx.pl': 'telefon',
  'olx.bg': 'телефон',
  'olx.ro': 'telefon',
  'olx.ua': 'телефон',
  'olx.in': 'iphone',
};

await Promise.all([
  ...Object.entries(queries).map(([domain, query]) =>
    check(domain, async () => {
      const search = await call('searchListings', { domain, query, limit: 50 });
      const first = search.data.listings.find(l => l.url.includes(domain));
      if (!first) throw new Error('no listings');
      const detail = await call('getListingDetails', { domain, listingId: first.id });
      if (detail.data.title !== first.title) throw new Error('details do not match search');
      return `${search.data.listings.length}/${search.data.totalCount} in ${search.ms}ms, details in ${detail.ms}ms`;
    })
  ),
  check('category, location, price, sort', async () => {
    const { data, ms } = await call('searchListings', {
      domain: 'olx.pt',
      query: 'iphone',
      category: 'tecnologia-e-informatica',
      location: 'lisboa',
      minPrice: 100,
      maxPrice: 300,
      sortBy: 'price-asc',
      limit: 5,
    });
    if (!data.listings.length) throw new Error('no listings');
    return `${data.listings.map(l => `${l.price} (${l.location})`).join(' | ')} in ${ms}ms`;
  }),
  check('olx.in category, location, price, sort', async () => {
    const { data, ms } = await call('searchListings', {
      domain: 'olx.in',
      query: 'iphone',
      category: 'mobile-phones',
      location: 'Navi Mumbai',
      minPrice: 10000,
      maxPrice: 30000,
      sortBy: 'price-asc',
      limit: 5,
    });
    if (!data.listings.length) throw new Error('no listings');
    if (!data.listings.every(l => l.location.includes('Navi Mumbai'))) throw new Error('wrong city');
    return `${data.listings.map(l => `${l.price} (${l.location})`).join(' | ')} in ${ms}ms`;
  }),
]);

await client.close();
process.exitCode = failed ? 1 : 0;
