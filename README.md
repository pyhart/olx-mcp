# OLX MCP Server

[![CI](https://github.com/pyhart/olx-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/pyhart/olx-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Search OLX and read listings from Claude or any other [MCP](https://modelcontextprotocol.io) client.

It uses plain HTTP with one request per call. There is no browser to install, no API key and no login.

| Site | Country | Currency |
| --- | --- | --- |
| `olx.pt` | Portugal | EUR |
| `olx.pl` | Poland | PLN |
| `olx.bg` | Bulgaria | BGN |
| `olx.ro` | Romania | RON |
| `olx.ua` | Ukraine | UAH |

## Install

Requires Node.js 18 or newer.

```bash
git clone https://github.com/pyhart/olx-mcp.git
cd olx-mcp
npm install
```

`npm install` also builds the server into `dist/`.

### Claude Code

```bash
claude mcp add olx-mcp -- node /absolute/path/to/olx-mcp/dist/index.js
```

### Claude Desktop

Add this to `claude_desktop_config.json`, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "olx-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/olx-mcp/dist/index.js"]
    }
  }
}
```

The file is in `%APPDATA%\Claude\` on Windows and `~/Library/Application Support/Claude/` on macOS. On Windows, write the path with forward slashes, for example `C:/tools/olx-mcp/dist/index.js`.

> The `olx-mcp` package on npm is the original browser-based project, not this one. Install from this repository.

## Usage

Ask in plain language:

- "Find iPhones in Lisboa on OLX Portugal between 100 and 300 euros, cheapest first."
- "Search OLX Poland for a telefon in Warszawa and show me the details of the first result."

## Tools

### `searchListings`

Needs `domain` and at least one of `query`, `category` or `location`.

| Parameter | Default | Description |
| --- | --- | --- |
| `domain` | required | One of the five sites above |
| `query` | | Search text, up to 100 characters |
| `category` | | Category path from an OLX URL, e.g. `tecnologia-e-informatica` |
| `location` | | City or region, e.g. `lisboa` |
| `minPrice`, `maxPrice` | | Price range in the site's currency |
| `sortBy` | `relevance` | `relevance`, `date`, `price-asc` or `price-desc` |
| `page` | `1` | Page number |
| `limit` | `20` | Listings to return from the page, 1 to 50 |

```json
{
  "listings": [
    {
      "id": "ABC12",
      "title": "Example phone",
      "price": "120 €",
      "location": "Lisboa, Olivais",
      "imageUrl": "https://...",
      "url": "https://www.olx.pt/d/anuncio/example-phone-IDABC12.html",
      "publishedAt": "2026-01-01T10:00:00.000Z"
    }
  ],
  "totalCount": 5156,
  "currentPage": 1,
  "totalPages": 25,
  "hasNextPage": true
}
```

### `getListingDetails`

| Parameter | Default | Description |
| --- | --- | --- |
| `domain` | required | The site the listing is on |
| `listingId` | required | The `id` from a search, or the part after `ID` in a listing URL |
| `includeImages` | `true` | Include all photo URLs |
| `includeSellerInfo` | `true` | Include seller name, business flag and member since date |

Returns the search fields plus `description`, `images` and `seller`.

## How it works

OLX pages carry the data they are rendered from as embedded JSON. The server requests the public search or listing page and reads that JSON, so it does not depend on page layout or CSS selectors. Network errors, rate limits and server errors are retried up to three times.

## Limits

- OLX serves at most 25 pages per search, even when `totalCount` is higher.
- With an explicit sort, promoted ads are listed after the sorted results, because OLX does not sort them.
- `seller.verified` means the seller has a business account. OLX does not expose phone numbers here.
- Results linking to partner sites cannot be opened with `getListingDetails`.
- If OLX changes its page format, calls fail with a clear error instead of returning empty results.

Use it at a reasonable rate and follow OLX's terms. This project is not affiliated with OLX.

## Development

```bash
npm run dev         # run from source
npm test            # unit tests, no network
npm run test:live   # build and check all five live sites
npm run lint
npm run type-check
```

```text
src/
  index.ts                  entry point (stdio)
  core/                     MCP server, tool registry, shared types
  tools/                    searchListings, getListingDetails
  validation/               input schemas
  scrapers/base/            HTTP client with timeout, retry and cancellation
  scrapers/olx/             URL building, page data parsing, per-site config
```

To debug the protocol: `npx @modelcontextprotocol/inspector node dist/index.js`

## Credits

Based on [l-margiela/olx-mcp](https://github.com/l-margiela/olx-mcp) by Łukasz Margiela. This version replaces its Playwright scraping with HTTP requests.

## License

[MIT](LICENSE)
