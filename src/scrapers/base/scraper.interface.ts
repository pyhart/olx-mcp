import { Result, ScraperConfig } from '../../core/types.js';

export interface IScraper<TQuery, TResult> {
  scrape(query: TQuery, signal?: AbortSignal): Promise<Result<TResult>>;
  validateQuery(query: unknown): query is TQuery;
}

/** A failure that repeating the request cannot fix, such as a 404 or changed page data. */
export class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

export class NotFoundError extends NonRetryableError {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export abstract class HttpScraper<TQuery, TResult> implements IScraper<TQuery, TResult> {
  constructor(protected readonly config: ScraperConfig) {}

  abstract scrape(query: TQuery, signal?: AbortSignal): Promise<Result<TResult>>;
  abstract validateQuery(query: unknown): query is TQuery;

  /** GETs a page, retrying network failures, 429 and 5xx with exponential backoff. */
  protected async fetchHtml(url: string, signal?: AbortSignal): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw new Error('Operation cancelled');
      try {
        return await this.requestOnce(url, signal);
      } catch (error) {
        if (signal?.aborted) throw new Error('Operation cancelled');
        if (error instanceof NonRetryableError || attempt >= this.config.retries) throw error;
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
      }
    }
  }

  private async requestOnce(url: string, signal?: AbortSignal): Promise<string> {
    // AbortSignal.any would do this, but it does not exist on Node 18.
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort();
    }, this.config.timeout);

    try {
      const response = await fetch(url, {
        headers: { 'user-agent': this.config.userAgent, accept: 'text/html' },
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        const message = `HTTP ${response.status} from ${url}`;
        if (response.status === 404 || response.status === 410) throw new NotFoundError(message);
        if (response.status === 429 || response.status >= 500) throw new Error(message);
        throw new NonRetryableError(message);
      }
      return await response.text();
    } catch (error) {
      if (timedOut) throw new Error(`Timed out after ${this.config.timeout}ms: ${url}`);
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}
