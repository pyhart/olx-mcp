import { NonRetryableError } from '../base/scraper.interface.js';

/** The parts of OLX's embedded ad object that this server reads. */
export interface OlxAd {
  readonly id: number;
  readonly title: string;
  readonly url: string;
  readonly description?: string | null;
  readonly createdTime?: string | null;
  readonly isBusiness?: boolean;
  readonly isPromoted?: boolean;
  readonly price?: { readonly displayValue?: string | null } | null;
  readonly photos?: readonly string[] | null;
  readonly location?: { readonly pathName?: string | null } | null;
  readonly user?: { readonly name?: string | null; readonly created?: string | null } | null;
}

export interface OlxPageState {
  readonly listing?: {
    readonly listing?: {
      readonly ads?: readonly OlxAd[];
      readonly pageNumber?: number;
      readonly totalPages?: number;
      readonly totalElements?: number;
      readonly visibleElements?: number;
    };
  };
  readonly ad?: { readonly ad?: OlxAd };
}

const MARKER = '__PRERENDERED_STATE__';

/**
 * OLX embeds the data each page is rendered from as a JSON document inside a
 * JS string literal: window.__PRERENDERED_STATE__ = "{\"listing\":...}".
 */
export const parsePageState = (html: string): OlxPageState => {
  const marker = html.indexOf(MARKER);
  const start = marker < 0 ? -1 : html.indexOf('"', marker + MARKER.length);
  let end = start;
  while (end >= 0) {
    end = html.indexOf('"', end + 1);
    let backslashes = 0;
    while (html[end - 1 - backslashes] === '\\') backslashes++;
    if (backslashes % 2 === 0) break;
  }

  try {
    if (start < 0 || end < 0) throw new Error('missing');
    return JSON.parse(JSON.parse(html.slice(start, end + 1)));
  } catch {
    throw new NonRetryableError('OLX page data not found. The page format has likely changed.');
  }
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

export const htmlToText = (html: string): string =>
  html
    .replace(/<br\s*\/?>\n?|<\/(?:p|li|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d{1,6});/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name) => ENTITIES[name]!)
    .trim();
