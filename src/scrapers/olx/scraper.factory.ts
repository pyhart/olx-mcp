import { OlxDomain } from '../../core/types.js';
import { BaseOlxScraper } from './base-olx.scraper.js';
import { OLXPTScraper } from './olx-pt.scraper.js';
import { OLXPLScraper } from './olx-pl.scraper.js';
import { OLXINScraper } from './olx-in.scraper.js';

export class OlxScraperFactory {
  private readonly scrapers = new Map<OlxDomain, BaseOlxScraper>();

  createScraper(domain: OlxDomain): BaseOlxScraper {
    // Check if we already have a scraper for this domain
    const existingScraper = this.scrapers.get(domain);
    if (existingScraper) {
      return existingScraper;
    }

    // Create new scraper based on domain
    let scraper: BaseOlxScraper;

    switch (domain) {
      case 'olx.pt':
        scraper = new OLXPTScraper();
        break;
      case 'olx.pl':
        scraper = new OLXPLScraper();
        break;
      case 'olx.bg':
        // For now, use base scraper with domain config
        scraper = new GenericOlxScraper('olx.bg');
        break;
      case 'olx.ro':
        scraper = new GenericOlxScraper('olx.ro');
        break;
      case 'olx.ua':
        scraper = new GenericOlxScraper('olx.ua');
        break;
      case 'olx.in':
        scraper = new OLXINScraper();
        break;
      default:
        throw new Error(`Unsupported OLX domain: ${domain}`);
    }

    // Cache the scraper
    this.scrapers.set(domain, scraper);
    return scraper;
  }

  getScraper(domain: OlxDomain): BaseOlxScraper {
    return this.createScraper(domain);
  }

  getAllScrapers(): Map<OlxDomain, BaseOlxScraper> {
    return new Map(this.scrapers);
  }

  hasScraper(domain: OlxDomain): boolean {
    return this.scrapers.has(domain);
  }

  clearCache(): void {
    this.scrapers.clear();
  }
}

// Domains with no behaviour of their own beyond their config entry.
class GenericOlxScraper extends BaseOlxScraper {
  constructor(domain: OlxDomain) {
    super(domain);
  }
}
