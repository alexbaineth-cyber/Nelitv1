import type { Express, Request, Response } from 'express';
import { CHANNELS_DATA } from '../data/channels.ts';
import { findChannelFromRoute, getChannelRouteSlug } from '../utils/channelRoute.ts';
import { findVodItemById, getCatalogSnapshot, refreshCatalog } from './vodSources.ts';
import { applyCachedTranslation } from './vodTranslation.ts';
import { applyCachedTmdb } from './vodTmdb.ts';
import type { VodItem } from '../types/vod.ts';

const SITEMAP_CHUNK_SIZE = 2500;
const TITLE_SUFFIX = 'Watch For Free On NeliTv';

export interface SeoPageMeta {
  title: string;
  description: string;
  canonicalUrl: string;
  imageUrl?: string;
  ogType?: 'website' | 'video.movie' | 'video.tv_show' | 'video.other';
  robots?: string;
  jsonLd?: Record<string, unknown> | Array<Record<string, unknown>>;
}

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLd(payload: unknown): string {
  return JSON.stringify(payload).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function isSafeHttpUrl(url?: string): url is string {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

export function getRequestBaseUrl(req: Request, fallbackPublicUrl: string): string {
  const fwdHost = req.headers['x-forwarded-host'];
  const hostRaw = Array.isArray(fwdHost) ? fwdHost[0] : fwdHost || req.headers.host;
  const host = String(hostRaw || '').split(',')[0].trim();

  if (
    host &&
    !host.includes('localhost') &&
    !host.includes('127.0.0.1') &&
    !host.includes('0.0.0.0')
  ) {
    const fwdProto = req.headers['x-forwarded-proto'];
    const proto = String(Array.isArray(fwdProto) ? fwdProto[0] : fwdProto || 'https').split(',')[0].trim();
    const safeProto = proto === 'http' ? 'http' : 'https';
    return `${safeProto}://${host}`.replace(/\/+$/, '');
  }

  return fallbackPublicUrl.replace(/\/+$/, '');
}

export function formatWatchTitle(rawTitle: string): string {
  const clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean) return TITLE_SUFFIX;
  return `${clean} | ${TITLE_SUFFIX}`;
}

function trimDescription(raw: string, maxLen = 158): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trimEnd()}...`;
}

function getAllVodPools(): { publicItems: VodItem[]; adultItems: VodItem[] } {
  const snap = getCatalogSnapshot();
  const publicItems: VodItem[] = [];
  const adultItems: VodItem[] = [];
  for (const item of snap.items) {
    if (item.isAdult || item.ageRating === '18+') {
      adultItems.push(item);
    } else {
      publicItems.push(item);
    }
  }
  return { publicItems, adultItems };
}

function resolveVodItemFresh(id: string): VodItem | null {
  const raw = findVodItemById(id);
  if (!raw) return null;
  return applyCachedTmdb(applyCachedTranslation(raw));
}

export function buildSeoMetaForPath(req: Request, fallbackPublicUrl: string): SeoPageMeta | null {
  const baseUrl = getRequestBaseUrl(req, fallbackPublicUrl);
  const rawPath = req.path || '/';
  const lowerPath = rawPath.toLowerCase().replace(/\/+$/, '') || '/';
  const defaultImage = `${baseUrl}/icon-512x512.png`;

  // VOD details or watch pages: /vod/:id and /vod/:id/play
  if (lowerPath.startsWith('/vod/')) {
    const rest = rawPath.slice('/vod/'.length).replace(/\/+$/, '');
    const isPlay = rest.toLowerCase().endsWith('/play');
    const encodedId = isPlay ? rest.slice(0, -'/play'.length) : rest;
    let id = encodedId;
    try {
      id = decodeURIComponent(encodedId);
    } catch {}

    const item = resolveVodItemFresh(id);
    if (item) {
      const title = formatWatchTitle(item.title);
      const kindLabel =
        item.contentType === 'series'
          ? 'TV Series'
          : item.contentType === 'short_drama'
          ? 'Short Drama'
          : item.contentType === 'anime'
          ? 'Anime'
          : 'Movie';
      const fallbackDesc = `Watch ${item.title}${item.year ? ` (${item.year})` : ''} full ${kindLabel.toLowerCase()} in HD with subtitles for free on NeliTv. Stream on mobile, PC, and Smart TV.`;
      const description = trimDescription(item.synopsis || fallbackDesc);
      const canonicalUrl = `${baseUrl}/vod/${encodeURIComponent(item.id)}`;
      const imageUrl = isSafeHttpUrl(item.backdropUrl)
        ? item.backdropUrl
        : isSafeHttpUrl(item.posterUrl)
        ? item.posterUrl
        : defaultImage;

      const schemaType = item.contentType === 'movie' ? 'Movie' : 'TVSeries';
      const ld: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@type': schemaType,
        name: item.title,
        alternateName: formatWatchTitle(item.title),
        url: canonicalUrl,
        description,
        image: imageUrl,
        genre: item.genres?.length ? item.genres : item.genre ? [item.genre] : undefined,
        datePublished: item.year || undefined,
        numberOfEpisodes: schemaType === 'TVSeries' && item.episodes?.length ? item.episodes.length : undefined,
        potentialAction: {
          '@type': 'WatchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${canonicalUrl}/play`,
            actionPlatform: [
              'http://schema.org/DesktopWebPlatform',
              'http://schema.org/MobileWebPlatform',
            ],
          },
        },
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
        },
      };
      if (item.rating && item.rating > 0) {
        ld.aggregateRating = {
          '@type': 'AggregateRating',
          ratingValue: Number(item.rating.toFixed(1)),
          bestRating: 10,
          ratingCount: item.voteCount && item.voteCount > 0 ? item.voteCount : 120,
        };
      }

      return {
        title,
        description,
        canonicalUrl,
        imageUrl,
        ogType: item.contentType === 'movie' ? 'video.movie' : 'video.tv_show',
        robots: item.isAdult || item.ageRating === '18+' ? 'index, follow' : 'index, follow, max-image-preview:large',
        jsonLd: ld,
      };
    }

    // Even if item isn't in memory yet, return a clean NeliTv title so crawlers still index properly
    const pretty = id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 60);
    return {
      title: formatWatchTitle(pretty || 'Stream Online'),
      description: `Stream ${pretty || 'movies and series'} online in HD for free on NeliTv.`,
      canonicalUrl: `${baseUrl}/vod/${encodeURIComponent(id)}`,
      imageUrl: defaultImage,
      ogType: 'video.other',
    };
  }

  // Category hub pages
  const categoryMeta: Record<string, { title: string; desc: string }> = {
    '/movies': {
      title: formatWatchTitle('Latest Movies & HD Cinema'),
      desc: 'Browse and stream thousands of full-length action, drama, comedy, and thriller movies in HD for free on NeliTv.',
    },
    '/series': {
      title: formatWatchTitle('TV Series & K-Dramas'),
      desc: 'Binge multi-episode TV series, K-Dramas, and trending shows in HD with subtitles for free on NeliTv.',
    },
    '/shorts': {
      title: formatWatchTitle('Short Dramas & Mini-Series'),
      desc: 'Watch fast-paced vertical and widescreen short dramas, romance, and modern mini-series for free on NeliTv.',
    },
    '/short-drama': {
      title: formatWatchTitle('Short Dramas & Mini-Series'),
      desc: 'Watch fast-paced vertical and widescreen short dramas, romance, and modern mini-series for free on NeliTv.',
    },
    '/anime': {
      title: formatWatchTitle('Anime, Donghua & Animation'),
      desc: 'Watch the latest Japanese anime, Chinese donghua, and animated movies in HD for free on NeliTv.',
    },
    '/animation': {
      title: formatWatchTitle('Anime, Donghua & Animation'),
      desc: 'Watch the latest Japanese anime, Chinese donghua, and animated movies in HD for free on NeliTv.',
    },
    '/midnight': {
      title: formatWatchTitle('Midnight 18+'),
      desc: 'Explore mature 18+ rated dramas and late-night titles on NeliTv.',
    },
    '/search': {
      title: formatWatchTitle('Search Movies, Series & Live TV'),
      desc: 'Search across tens of thousands of movies, series, short dramas, anime, and live TV channels on NeliTv.',
    },
    '/download': {
      title: 'Download NeliTv App & APK | Watch For Free On NeliTv',
      desc: 'Download the official NeliTv Android app for phones, tablets, and Smart TVs to stream Live TV, movies, and series.',
    },
  };

  if (categoryMeta[lowerPath]) {
    const cm = categoryMeta[lowerPath];
    return {
      title: cm.title,
      description: cm.desc,
      canonicalUrl: `${baseUrl}${lowerPath}`,
      imageUrl: defaultImage,
      ogType: 'website',
      robots: 'index, follow, max-image-preview:large',
    };
  }

  // Homepage
  if (lowerPath === '/') {
    return {
      title: 'NeliTv | Watch Movies, Series, Anime, Shorts & Live TV Free',
      description:
        'Stream thousands of Movies, TV Series, Short Dramas, Anime, and Live TV Sports in HD on NeliTv. Available on Web, Android, PC, and Smart TV.',
      canonicalUrl: `${baseUrl}/`,
      imageUrl: defaultImage,
      ogType: 'website',
      robots: 'index, follow, max-image-preview:large',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: 'NeliTv',
          url: `${baseUrl}/`,
          potentialAction: {
            '@type': 'SearchAction',
            target: {
              '@type': 'EntryPoint',
              urlTemplate: `${baseUrl}/search?q={search_term_string}`,
            },
            'query-input': 'required name=search_term_string',
          },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: 'NeliTv',
          url: `${baseUrl}/`,
          applicationCategory: 'MultimediaApplication',
          operatingSystem: 'Android, Smart TV, Web, Windows, macOS, iOS',
          description:
            'Watch Movies, TV Series, Short Dramas, Anime, and Live TV Sports in HD for free on NeliTv.',
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'USD',
          },
        },
      ],
    };
  }

  // Live TV channel slug route (e.g. /azam-one, /azam-sports-1-hd, /sinema-zetu)
  const ch = findChannelFromRoute(rawPath, CHANNELS_DATA);
  if (ch) {
    const slug = getChannelRouteSlug(ch);
    const canonicalUrl = `${baseUrl}/${slug}`;
    const title = formatWatchTitle(`${ch.name} Live`);
    const description = trimDescription(
      ch.description || `Watch ${ch.name} live TV streaming in HD online on NeliTv. Live sports, news, movies, and entertainment.`
    );
    const imageUrl = isSafeHttpUrl(ch.thumbnailUrl) ? ch.thumbnailUrl : defaultImage;
    return {
      title,
      description,
      canonicalUrl,
      imageUrl,
      ogType: 'video.other',
      robots: 'index, follow, max-image-preview:large',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        name: `${ch.name} Live`,
        description,
        thumbnailUrl: imageUrl,
        uploadDate: new Date().toISOString().split('T')[0],
        contentUrl: canonicalUrl,
        potentialAction: {
          '@type': 'WatchAction',
          target: canonicalUrl,
        },
      },
    };
  }

  return null;
}

export function injectSeoIntoHtml(html: string, meta: SeoPageMeta): string {
  const safeTitle = escapeHtml(meta.title);
  const safeDesc = escapeHtml(meta.description);
  const safeCanon = escapeHtml(meta.canonicalUrl);
  const safeImg = escapeHtml(meta.imageUrl || '');
  const safeType = escapeHtml(meta.ogType || 'website');
  const safeRobots = escapeHtml(meta.robots || 'index, follow, max-image-preview:large');

  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}" />`)
    .replace(/<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${safeCanon}" />`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}" />`)
    .replace(/<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:type" content="${safeType}" />`)
    .replace(/<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${safeCanon}" />`)
    .replace(/<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${safeTitle}" />`)
    .replace(/<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${safeDesc}" />`);

  if (safeImg) {
    out = out.replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${safeImg}" />`
    );
  }

  const extraTags: string[] = [`<meta name="robots" content="${safeRobots}" />`];
  if (safeImg) {
    extraTags.push(`<meta name="twitter:image" content="${safeImg}" />`);
  }
  if (meta.jsonLd) {
    const blocks = Array.isArray(meta.jsonLd) ? meta.jsonLd : [meta.jsonLd];
    // Replace existing default JSON-LD block cleanly so structured data never conflicts
    out = out.replace(/<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/i, '');
    for (const block of blocks) {
      extraTags.push(`<script type="application/ld+json">${safeJsonLd(block)}</script>`);
    }
  }

  return out.replace('</head>', `    ${extraTags.join('\n    ')}\n  </head>`);
}

function buildVodSitemapXml(items: VodItem[], baseUrl: string, today: string): string {
  const entries = items
    .map((item) => {
      const loc = `${baseUrl}/vod/${encodeURIComponent(item.id)}`;
      const lastmod =
        item.updatedAt && /^\d{4}-\d{2}-\d{2}/.test(item.updatedAt)
          ? item.updatedAt.slice(0, 10)
          : today;
      const priority = item.year && item.year >= '2025' ? '0.9' : '0.8';
      const imgUrl = isSafeHttpUrl(item.posterUrl)
        ? item.posterUrl
        : isSafeHttpUrl(item.backdropUrl)
        ? item.backdropUrl
        : '';
      const imgBlock = imgUrl
        ? `\n    <image:image>\n      <image:loc>${escapeXml(imgUrl)}</image:loc>\n      <image:title>${escapeXml(formatWatchTitle(item.title))}</image:title>\n    </image:image>`
        : '';
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${escapeXml(lastmod)}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>${imgBlock}\n  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${entries}\n</urlset>`;
}

export function registerSeoRoutes(app: Express, fallbackPublicUrl: string): void {
  // 1. Dynamic Robots.txt referencing active domain's sitemap index
  app.get('/robots.txt', (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req, fallbackPublicUrl);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /stream/',
        'Disallow: /neli-ai',
        'Disallow: /brain-chat',
        'Disallow: /server',
        '',
        `Sitemap: ${baseUrl}/sitemap.xml`,
        '',
      ].join('\n')
    );
  });

  // 2. Sharded Sitemap Index for Google Search Console (indexes ALL movies, series, shorts, anime & live channels)
  app.get('/sitemap.xml', async (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req, fallbackPublicUrl);
    const today = new Date().toISOString().split('T')[0];

    let snap = getCatalogSnapshot();
    if (snap.items.length === 0) {
      await refreshCatalog(false).catch(() => {});
      snap = getCatalogSnapshot();
    }

    const { publicItems, adultItems } = getAllVodPools();
    const publicChunks = Math.max(1, Math.ceil(publicItems.length / SITEMAP_CHUNK_SIZE));

    const sitemapEntries: string[] = [
      `  <sitemap>\n    <loc>${escapeXml(`${baseUrl}/sitemaps/pages.xml`)}</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`,
    ];

    for (let i = 1; i <= publicChunks; i++) {
      sitemapEntries.push(
        `  <sitemap>\n    <loc>${escapeXml(`${baseUrl}/sitemaps/vod-${i}.xml`)}</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`
      );
    }

    if (adultItems.length > 0) {
      sitemapEntries.push(
        `  <sitemap>\n    <loc>${escapeXml(`${baseUrl}/sitemaps/vod-adult.xml`)}</loc>\n    <lastmod>${today}</lastmod>\n  </sitemap>`
      );
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries.join('\n')}\n</sitemapindex>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
    return res.send(xml);
  });

  // 3. Core Pages + Live TV Channels Sitemap
  app.get('/sitemaps/pages.xml', (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req, fallbackPublicUrl);
    const today = new Date().toISOString().split('T')[0];

    const corePaths: Array<{ path: string; priority: string; changefreq: string }> = [
      { path: '/', priority: '1.0', changefreq: 'hourly' },
      { path: '/movies', priority: '0.95', changefreq: 'hourly' },
      { path: '/series', priority: '0.95', changefreq: 'hourly' },
      { path: '/shorts', priority: '0.95', changefreq: 'daily' },
      { path: '/anime', priority: '0.9', changefreq: 'daily' },
      { path: '/search', priority: '0.8', changefreq: 'daily' },
      { path: '/download', priority: '0.8', changefreq: 'weekly' },
      { path: '/about', priority: '0.5', changefreq: 'monthly' },
      { path: '/privacy', priority: '0.5', changefreq: 'monthly' },
      { path: '/terms', priority: '0.5', changefreq: 'monthly' },
      { path: '/contact', priority: '0.5', changefreq: 'monthly' },
    ];

    const coreXml = corePaths
      .map(
        (p) =>
          `  <url>\n    <loc>${escapeXml(`${baseUrl}${p.path}`)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${p.changefreq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>`
      )
      .join('\n');

    const channelXml = CHANNELS_DATA.map((ch) => {
      const slug = getChannelRouteSlug(ch);
      const loc = `${baseUrl}/${slug}`;
      const imgBlock = isSafeHttpUrl(ch.thumbnailUrl)
        ? `\n    <image:image>\n      <image:loc>${escapeXml(ch.thumbnailUrl)}</image:loc>\n      <image:title>${escapeXml(formatWatchTitle(`${ch.name} Live`))}</image:title>\n    </image:image>`
        : '';
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.9</priority>${imgBlock}\n  </url>`;
    }).join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${coreXml}\n${channelXml}\n</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
    return res.send(xml);
  });

  // 4. Sharded Public VOD Sitemaps (Movies, Series, Shorts, Anime)
  app.get('/sitemaps/vod-:chunk.xml', async (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req, fallbackPublicUrl);
    const today = new Date().toISOString().split('T')[0];
    const chunkRaw = String(req.params.chunk || '').trim().toLowerCase();

    let snap = getCatalogSnapshot();
    if (snap.items.length === 0) {
      await refreshCatalog(false).catch(() => {});
      snap = getCatalogSnapshot();
    }

    const { publicItems, adultItems } = getAllVodPools();

    if (chunkRaw === 'adult') {
      const xml = buildVodSitemapXml(adultItems.slice(0, SITEMAP_CHUNK_SIZE * 4), baseUrl, today);
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
      return res.send(xml);
    }

    const chunkNum = Number.parseInt(chunkRaw, 10);
    if (!Number.isFinite(chunkNum) || chunkNum < 1) {
      return res.status(404).send('Sitemap chunk not found');
    }

    const start = (chunkNum - 1) * SITEMAP_CHUNK_SIZE;
    const slice = publicItems.slice(start, start + SITEMAP_CHUNK_SIZE);
    if (slice.length === 0 && chunkNum > 1) {
      return res.status(404).send('Sitemap chunk not found');
    }

    const xml = buildVodSitemapXml(slice, baseUrl, today);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
    return res.send(xml);
  });

  // 5. IndexNow key verification file (if INDEXNOW_KEY env var is configured)
  const indexNowKey = (process.env.INDEXNOW_KEY || '').trim();
  if (/^[a-zA-Z0-9-]{8,128}$/.test(indexNowKey)) {
    app.get(`/${indexNowKey}.txt`, (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(indexNowKey);
    });
  }

  // 6. SEO Health & Preview endpoint
  app.get('/api/seo/status', (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req, fallbackPublicUrl);
    const { publicItems, adultItems } = getAllVodPools();
    const publicChunks = Math.max(1, Math.ceil(publicItems.length / SITEMAP_CHUNK_SIZE));
    return res.json({
      success: true,
      baseUrl,
      sitemapIndex: `${baseUrl}/sitemap.xml`,
      robotsTxt: `${baseUrl}/robots.txt`,
      indexedCounts: {
        channels: CHANNELS_DATA.length,
        publicVod: publicItems.length,
        adultVod: adultItems.length,
        totalUrls: 11 + CHANNELS_DATA.length + publicItems.length + adultItems.length,
        sitemapChunks: publicChunks + (adultItems.length > 0 ? 2 : 1),
      },
      titleFormatExample: formatWatchTitle('Avengers Dooms Day'),
      indexNowConfigured: Boolean(indexNowKey),
    });
  });

  // 7. Optional IndexNow instant URL submission endpoint (pings Bing/Yandex/IndexNow network)
  app.post('/api/seo/indexnow', async (req: Request, res: Response) => {
    if (!indexNowKey) {
      return res.json({
        success: false,
        message: 'Set INDEXNOW_KEY in environment variables to enable instant IndexNow pings.',
      });
    }
    const baseUrl = getRequestBaseUrl(req, fallbackPublicUrl);
    let host = '';
    try {
      host = new URL(baseUrl).host;
    } catch {}
    const { publicItems } = getAllVodPools();
    const urlList = [
      `${baseUrl}/`,
      `${baseUrl}/movies`,
      `${baseUrl}/series`,
      `${baseUrl}/shorts`,
      `${baseUrl}/anime`,
      ...publicItems.slice(0, 200).map((it) => `${baseUrl}/vod/${encodeURIComponent(it.id)}`),
    ];
    try {
      const resp = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host,
          key: indexNowKey,
          keyLocation: `${baseUrl}/${indexNowKey}.txt`,
          urlList,
        }),
      });
      return res.json({
        success: resp.ok,
        status: resp.status,
        submittedCount: urlList.length,
      });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || 'IndexNow request failed',
      });
    }
  });
}
