import { BaseOlxScraper } from './base-olx.scraper.js';

/**
 * OLX Poland. Id extraction and listing lookup are identical across domains
 * and live in BaseOlxScraper; only the domain binding differs.
 */
export class OLXPLScraper extends BaseOlxScraper {
  constructor() {
    super('olx.pl');
  }
}
