import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { OLXMCPServer } from './server.js';

describe('OLXMCPServer', () => {
  let server: OLXMCPServer;
  let client: Client;

  beforeEach(async () => {
    server = new OLXMCPServer({ name: 'test', version: '1.0.0' });
    await server.initialize();
    client = new Client({ name: 'client', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
  });

  afterEach(async () => {
    await client.close();
    await server.cleanup();
  });

  it('lists both tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name)).toEqual(['searchListings', 'getListingDetails']);
  });

  it('returns tool results as JSON text', async () => {
    const state = JSON.stringify({ listing: { listing: { ads: [], visibleElements: 0 } } });
    const page = `__PRERENDERED_STATE__= ${JSON.stringify(state)};`;
    vi.stubGlobal('fetch', async () => new Response(page));
    const result = await client.callTool({
      name: 'searchListings',
      arguments: { domain: 'olx.pt', query: 'x' },
    });
    const [content] = result.content as { text: string }[];
    expect(JSON.parse(content!.text)).toMatchObject({ listings: [], totalCount: 0 });
  });

  it('rejects unknown tools and invalid arguments', async () => {
    await expect(client.callTool({ name: 'nope' })).rejects.toThrow('Tool not found');
    await expect(
      client.callTool({ name: 'searchListings', arguments: { domain: 'olx.xx' } })
    ).rejects.toThrow('Validation error');
  });
});
