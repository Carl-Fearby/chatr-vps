import { Router } from 'express';
import { authenticateToken } from '../middleware/auth';

const router = Router();

interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  favicon: string | null;
}

const cache = new Map<string, { data: LinkPreview; expiresAt: number }>();
const CACHE_TTL = 60 * 60 * 1000;
const FETCH_TIMEOUT = 10_000;

function resolveUrl(relative: string | undefined, base: string): string | null {
  if (!relative) return null;
  try {
    return new URL(relative, base).href;
  } catch {
    return null;
  }
}

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1].toLowerCase() === 'x'
        ? parseInt(entity.slice(2), 16)
        : parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return match; }
      }
      return match;
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function parseTagAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const body = tag.replace(/^<\s*[a-z0-9:-]+/i, '').replace(/\/?\s*>$/, '');
  const attrRe = /([a-z_:][-a-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(body))) {
    const name = match[1].toLowerCase();
    if (!(name in attrs)) {
      attrs[name] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
    }
  }
  return attrs;
}

function parseHtmlMetadata(html: string) {
  const meta = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = parseTagAttributes(tag);
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content !== undefined && !meta.has(key)) meta.set(key, attrs.content);
  }

  const iconHrefs = new Map<string, string>();
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const attrs = parseTagAttributes(tag);
    const rel = (attrs.rel || '').trim().toLowerCase();
    if (rel && attrs.href !== undefined && !iconHrefs.has(rel)) iconHrefs.set(rel, attrs.href);
  }

  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]*>/g, '')).trim()
    : '';

  return { meta, iconHrefs, pageTitle };
}

// oEmbed providers for sites that ship OG tags deep in JS-heavy pages
const OEMBED_ENDPOINTS: Array<{ test: RegExp; url: (u: string) => string; siteName: string }> = [
  {
    test: /^https?:\/\/(www\.)?youtube\.com\/watch/,
    url: (u) => `https://www.youtube.com/oembed?url=${encodeURIComponent(u)}&format=json`,
    siteName: 'YouTube',
  },
  {
    test: /^https?:\/\/youtu\.be\//,
    url: (u) => `https://www.youtube.com/oembed?url=${encodeURIComponent(u)}&format=json`,
    siteName: 'YouTube',
  },
  {
    test: /^https?:\/\/(www\.)?vimeo\.com\/\d+/,
    url: (u) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`,
    siteName: 'Vimeo',
  },
  {
    test: /^https?:\/\/(open\.)?spotify\.com\//,
    url: (u) => `https://open.spotify.com/oembed?url=${encodeURIComponent(u)}`,
    siteName: 'Spotify',
  },
  {
    test: /^https?:\/\/(www\.)?twitter\.com\/|^https?:\/\/x\.com\//,
    url: (u) => `https://publish.twitter.com/oembed?url=${encodeURIComponent(u)}`,
    siteName: 'X',
  },
];

async function fetchViaOembed(url: string, endpoint: typeof OEMBED_ENDPOINTS[0]): Promise<LinkPreview | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(endpoint.url(url), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    return {
      url,
      title: data.title || null,
      description: data.author_name ? `By ${data.author_name}` : null,
      image: data.thumbnail_url || null,
      siteName: data.provider_name || endpoint.siteName,
      favicon: null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchViaHtml(url: string): Promise<LinkPreview> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('xhtml') && !contentType.includes('text/plain')) {
      throw new Error('Not HTML');
    }

    const html = await res.text();

    // Parse only <head> if possible to speed things up
    const headEnd = html.indexOf('</head>');
    const parseChunk = headEnd > 0 ? html.slice(0, headEnd + 7) : html.slice(0, 800_000);

    const { meta, iconHrefs, pageTitle } = parseHtmlMetadata(parseChunk);

    const ogTitle = meta.get('og:title');
    const ogDesc = meta.get('og:description');
    const ogImage = meta.get('og:image');
    const ogSiteName = meta.get('og:site_name');
    const twitterTitle = meta.get('twitter:title');
    const twitterDesc = meta.get('twitter:description');
    const twitterImage = meta.get('twitter:image');

    const title = ogTitle || twitterTitle || pageTitle || null;
    const description = ogDesc || twitterDesc || meta.get('description') || null;
    const image = resolveUrl(ogImage || twitterImage || undefined, url);
    const siteName = ogSiteName || new URL(url).hostname.replace(/^www\./, '') || null;

    const faviconHref =
      iconHrefs.get('icon') ||
      iconHrefs.get('shortcut icon') ||
      iconHrefs.get('apple-touch-icon');
    const favicon = resolveUrl(faviconHref, url) || resolveUrl('/favicon.ico', url);

    return { url, title, description, image, siteName, favicon };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPreview(url: string): Promise<LinkPreview> {
  const cached = cache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  // Try oEmbed first for known providers
  const oembedProvider = OEMBED_ENDPOINTS.find(e => e.test.test(url));
  if (oembedProvider) {
    const result = await fetchViaOembed(url, oembedProvider);
    if (result && (result.title || result.image)) {
      cache.set(url, { data: result, expiresAt: Date.now() + CACHE_TTL });
      return result;
    }
  }

  // Fall back to HTML scraping
  const data = await fetchViaHtml(url);
  cache.set(url, { data, expiresAt: Date.now() + CACHE_TTL });
  return data;
}

/**
 * @swagger
 * /api/link-preview:
 *   get:
 *     summary: Fetch Open Graph preview for a URL
 *     tags: [Link Preview]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: url
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Link preview metadata
 */
router.get('/', authenticateToken, async (req, res) => {
  const { url } = req.query;

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'url query parameter is required' });
  }

  try {
    new URL(url);
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  try {
    const hostname = new URL(url).hostname;
    if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[::1\])/.test(hostname)) {
      return res.status(400).json({ error: 'Private URLs are not allowed' });
    }
  } catch /* istanbul ignore next */ {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  try {
    const preview = await fetchPreview(url);
    res.json(preview);
  } catch (error: any) {
    console.error('Link preview fetch error for', url, ':', error?.message);
    res.json({
      url,
      title: null,
      description: null,
      image: null,
      siteName: (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; } })(),
      favicon: null,
    });
  }
});

export default router;
