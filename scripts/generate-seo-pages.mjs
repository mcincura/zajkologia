import process from 'node:process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Carrot } from 'lucide-react';
import { rehypeMarkdownImages } from '../src/utils/markdownImages.js';
import { products as frontendProducts } from '../src/data/products.js';
import { aboutContent } from '../src/data/about.js';
import {
  extractMarkdownHeadings,
  rehypeHeadingIds,
  selectTableOfContentsHeadings,
} from '../src/utils/markdownHeadings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');

const SITE_URL = normalizeBaseUrl(process.env.VITE_PUBLIC_SITE_URL || 'https://zajkologia.com');
const API_BASE_URL = normalizeBaseUrl(
  process.env.VITE_SEO_API_BASE_URL || process.env.VITE_API_BASE_URL || 'https://zajky.zentrobot.io'
);
const BUILD_DATE = new Date().toISOString().slice(0, 10);
const DEFAULT_IMAGE = `${SITE_URL}/zajo.png`;

const HOME_TITLE = 'Zajkológia | Starostlivosť o králiky zrozumiteľne';
const HOME_DESCRIPTION =
  'Zrozumiteľné články a praktické digitálne príručky pre starostlivosť o králiky.';
const TERMS_TITLE = 'Obchodné podmienky | Zajkológia';
const TERMS_DESCRIPTION =
  'Obchodné podmienky pre digitálne produkty Zajkológie vrátane platby, doručenia PDF a súhlasu s okamžitým dodaním.';
const ABOUT_TITLE = 'O nás | Zajkológia';
const ABOUT_DESCRIPTION =
  'Kto stojí za Zajkológiou: Stanka, autorka príručiek o starostlivosti o králiky, prevencii, výžive, správaní a welfare.';
const ADMIN_TITLE = 'Admin | Zajkológia';
const ADMIN_DESCRIPTION = 'Administrácia obsahu Zajkológie.';

function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function routeUrl(routePath) {
  if (routePath === '/') return `${SITE_URL}/`;
  return `${SITE_URL}${routePath}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/\n/g, ' ');
}

function escapeJsonLd(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function stripMarkdown(value) {
  return String(value || '')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/[`*_>#-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function textSnippet(value, maxLength = 155) {
  const normalized = stripMarkdown(value);
  if (normalized.length <= maxLength) return normalized;
  const sliced = normalized.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${sliced.slice(0, lastSpace > 80 ? lastSpace : sliced.length).trim()}…`;
}

function absoluteUrl(value) {
  const url = String(value || '').trim();
  if (!url) return DEFAULT_IMAGE;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return `${SITE_URL}${url}`;
  return `${SITE_URL}/${url}`;
}

function toSitemapDate(value) {
  if (!value) return BUILD_DATE;
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  const datePart = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : BUILD_DATE;
}

function parseFaqContent(faqContent) {
  if (!faqContent) return [];
  if (Array.isArray(faqContent)) return faqContent;
  try {
    const parsed = JSON.parse(faqContent);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatPriceFromMinorUnits(amount, currency) {
  return new Intl.NumberFormat('sk-SK', {
    style: 'currency',
    currency: String(currency || 'EUR').toUpperCase(),
  }).format(amount / 100);
}

function schemaPrice(amount) {
  return (amount / 100).toFixed(2);
}

function parseMinorUnitsFromPrice(price) {
  const normalized = String(price || '')
    .replace(/\s/g, '')
    .replace(',', '.')
    .match(/\d+(?:\.\d{1,2})?/);

  if (!normalized) return null;

  const amount = Number.parseFloat(normalized[0]);
  if (!Number.isFinite(amount)) return null;

  return Math.round(amount * 100);
}

async function fetchJson(apiPath) {
  const url = `${API_BASE_URL}${apiPath}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'zajkologia-seo-generator',
      },
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`SEO API request failed: ${response.status} ${url} ${body.slice(0, 300)}`);
    }

    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function mapPost(post) {
  return {
    id: post.id,
    slug: String(post.slug || '').trim(),
    title: String(post.title || '').trim(),
    excerpt: post.excerpt || '',
    content: post.contentMd || '',
    image: post.imageUrl || '',
    author: post.author || 'Tím Zajkológia',
    category: post.category || '',
    categoryId: post.categoryId ?? null,
    date: post.date || '',
    updatedAt: post.updatedAt || post.date || '',
    hasFaq: Boolean(post.hasFaq),
    faqItems: parseFaqContent(post.faqContent).filter((faq) => faq?.question && faq?.answer),
  };
}

function mergeProducts(apiProducts) {
  const apiBySlug = new Map(apiProducts.map((product) => [product.slug, product]));
  const defaultsBySlug = new Map(frontendProducts.map((product) => [product.slug, product]));
  // The public CMS catalog is authoritative: archived/removed products must not
  // block deployment, and newly published products need static pages as well.
  const publicProducts = [
    ...apiProducts.map((product) => ({ ...defaultsBySlug.get(product.slug), ...product })),
    ...frontendProducts.filter((product) => product.isMock && !apiBySlug.has(product.slug)),
  ];

  return publicProducts.map((product) => {
    const apiProduct = apiBySlug.get(product.slug);
    if (!apiProduct) {
      if (!product.isMock) {
        throw new Error(`Missing live product data for ${product.slug}`);
      }

      const amount = parseMinorUnitsFromPrice(product.price);
      if (typeof amount !== 'number') {
        throw new Error(`Missing preview price data for ${product.slug}`);
      }

      return {
        ...product,
        amount,
        currency: 'EUR',
        stripePriceActive: false,
        seoAvailability: 'https://schema.org/PreOrder',
      };
    }

    if (typeof apiProduct.amount !== 'number' || !apiProduct.currency) {
      throw new Error(`Missing live price data for ${product.slug}`);
    }

    const price =
      apiProduct.price && apiProduct.price !== 'Cena v pokladni'
        ? apiProduct.price
        : formatPriceFromMinorUnits(apiProduct.amount, apiProduct.currency);

    if (!price || price === 'Cena v pokladni') {
      throw new Error(`Invalid product price for ${product.slug}`);
    }

    return {
      ...product,
      price,
      amount: apiProduct.amount,
      currency: String(apiProduct.currency).toUpperCase(),
      stripePriceActive: Boolean(apiProduct.stripePriceActive),
    };
  });
}

function markdownToHtml(markdown) {
  return renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      {
        remarkPlugins: [remarkGfm],
        rehypePlugins: [rehypeHeadingIds, rehypeMarkdownImages],
        components: {
          a: ({ children, href }) =>
            React.createElement('a', { href: href || '', rel: 'noreferrer' }, children),
          img: ({ src, alt, title }) =>
            React.createElement('img', {
              className: 'markdown-content__image',
              src: src ? absoluteUrl(src) : '',
              alt: alt || '',
              title,
              loading: 'lazy',
              decoding: 'async',
            }),
        },
      },
      markdown || ''
    )
  );
}

function extractHeadTags(templateHtml) {
  const headMatch = templateHtml.match(/<head>([\s\S]*?)<\/head>/i);
  if (!headMatch) {
    return { assetTags: '', securityMetaTags: '' };
  }

  const headHtml = headMatch[1];
  const scriptTags = [...headHtml.matchAll(/<script\b[^>]*\bsrc="[^"]*"[^>]*><\/script>/gi)];
  const linkTags = [...headHtml.matchAll(/<link\b[^>]*>/gi)];
  const securityMetaTags = [
    ...headHtml.matchAll(
      /<meta\b(?=[^>]*\bhttp-equiv=["']Content-Security-Policy["'])[^>]*>/gi
    ),
  ]
    .map((match) => match[0])
    .join('\n');

  const assetTags = [...scriptTags, ...linkTags]
    .map((match) => match[0])
    .filter((tag) => tag.includes('/assets/'))
    .join('\n');

  return { assetTags, securityMetaTags };
}

function buildHead(
  { title, description, canonical, image = DEFAULT_IMAGE, type = 'website', jsonLd = [], extraMeta = [], chat = false },
  { assetTags, securityMetaTags }
) {
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeAttr(description);
  const safeCanonical = escapeAttr(canonical);
  const safeImage = escapeAttr(image);

  return `<head>
  <meta charset="UTF-8" />
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
  <link rel="icon" type="image/x-icon" href="/favicon.ico?v=20260615" />
  <link rel="shortcut icon" href="/favicon.ico?v=20260615" />
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
  <link rel="manifest" href="${chat ? '/admin-chat.webmanifest' : '/site.webmanifest'}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0${chat ? ', viewport-fit=cover' : ''}" />
  ${chat ? `<meta name="apple-mobile-web-app-title" content="Zajko Chat" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="theme-color" content="#3c0919" />` : ''}
  ${securityMetaTags}
  <title>${safeTitle}</title>
  <meta name="description" content="${safeDescription}" />
  <link rel="canonical" href="${safeCanonical}" />
  <meta property="og:locale" content="sk_SK" />
  <meta property="og:site_name" content="Zajkológia" />
  <meta property="og:type" content="${escapeAttr(type)}" />
  <meta property="og:title" content="${safeTitle}" />
  <meta property="og:description" content="${safeDescription}" />
  <meta property="og:url" content="${safeCanonical}" />
  <meta property="og:image" content="${safeImage}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${safeTitle}" />
  <meta name="twitter:description" content="${safeDescription}" />
  <meta name="twitter:image" content="${safeImage}" />
  ${extraMeta.join('\n  ')}
  ${jsonLd
    .map(
      (entry) =>
        `<script type="application/ld+json">${escapeJsonLd(entry)}</script>`
    )
    .join('\n  ')}
  <style>
    .seo-fallback { max-width: 960px; margin: 0 auto; padding: 2rem 1rem 4rem; color: #260c1a; font-family: Inter, system-ui, -apple-system, sans-serif; line-height: 1.65; }
    .seo-fallback h1 { font-size: clamp(2rem, 6vw, 3.2rem); line-height: 1.08; margin: 0 0 1rem; }
    .seo-fallback h2 { margin-top: 2rem; }
    .seo-fallback [id] { scroll-margin-top: 6rem; }
    .seo-fallback a:not(:where(.post-card__link)) { color: #7a3f00; font-weight: 700; }
    .seo-fallback img:not(:where(.post-card__image)) { max-width: 100%; height: auto; border-radius: 8px; margin: 1rem 0; }
    .seo-fallback__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 1rem; }
    .seo-fallback__card { border: 1px solid #ead7c8; border-radius: 8px; padding: 1rem; background: #fffaf4; }
    .seo-fallback__muted { color: #6b5560; }
    .seo-fallback__toc { margin: 1.5rem 0 2rem; padding: 1rem 1.25rem; border: 1px solid #dec3bb; border-radius: 12px; background: #fffaf4; }
    .seo-fallback__toc h2 { margin: 0 0 0.65rem; font-size: 1.25rem; }
    .seo-fallback__toc ul { margin: 0; padding: 0; list-style: none; }
    .seo-fallback__toc li + li { margin-top: 0.35rem; }
  </style>
${assetTags}
</head>`;
}

function renderPage(templateHtml, headTags, meta, bodyHtml) {
  const htmlWithLang = templateHtml.replace(/<html\b[^>]*>/i, '<html lang="sk-SK">');
  const withHead = htmlWithLang.replace(/<head>[\s\S]*?<\/head>/i, buildHead(meta, headTags));
  const withBody = withHead.replace('<div id="root"></div>', `<div id="root">${bodyHtml}</div>`);

  if (withBody === withHead) {
    throw new Error('Could not find empty #root in Vite build output.');
  }

  return withBody;
}

function organizationSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Zajkológia',
    url: routeUrl('/'),
    logo: DEFAULT_IMAGE,
  };
}

function websiteSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Zajkológia',
    url: routeUrl('/'),
    inLanguage: 'sk-SK',
  };
}

function breadcrumbSchema(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

function articleSchema(post, canonical, image) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: post.title,
    description: textSnippet(post.excerpt || post.content),
    image: [image],
    datePublished: post.date || undefined,
    dateModified: post.updatedAt || post.date || undefined,
    author: {
      '@type': 'Person',
      name: post.author || 'Tím Zajkológia',
    },
    publisher: {
      '@type': 'Organization',
      name: 'Zajkológia',
      logo: {
        '@type': 'ImageObject',
        url: DEFAULT_IMAGE,
      },
    },
    mainEntityOfPage: canonical,
    inLanguage: 'sk-SK',
  };
}

function faqSchema(faqItems) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqItems.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };
}

function productSchema(product, canonical, image) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.shortDescription || product.description,
    image: [image],
    url: canonical,
    brand: {
      '@type': 'Brand',
      name: 'Zajkológia',
    },
    offers: {
      '@type': 'Offer',
      url: canonical,
      price: schemaPrice(product.amount),
      priceCurrency: product.currency,
      availability: product.seoAvailability || (product.stripePriceActive
        ? 'https://schema.org/InStock'
        : 'https://schema.org/OutOfStock'),
      itemCondition: 'https://schema.org/NewCondition',
    },
  };
}

function homeBody(posts, products) {
  const latestPosts = posts.slice(0, 30);

  return `<main class="seo-fallback">
    <section>
      <p class="seo-fallback__muted">Starostlivosť o králiky</p>
      <h1>Zajkológia</h1>
      <p>${escapeHtml(HOME_DESCRIPTION)}</p>
    </section>
    <p><a href="/o-nas">Kto stojí za Zajkológiou</a></p>
    <section id="produkty">
      <h2>Produkty</h2>
      <div class="seo-fallback__grid">
        ${products
          .map(
            (product) => `<article class="seo-fallback__card">
              <h3><a href="/product/${escapeAttr(product.slug)}">${escapeHtml(product.name)}</a></h3>
              <p>${escapeHtml(product.shortDescription || product.description)}</p>
              <p><strong>${escapeHtml(product.price)}</strong></p>
            </article>`
          )
          .join('\n')}
      </div>
    </section>
    <section>
      <h2>Najnovšie články</h2>
      <div class="post-grid">
        ${latestPosts
          .map(
            (post) => `<article class="post-card">
              <a class="post-card__link" href="/post/${escapeAttr(post.slug)}" aria-label="${escapeAttr(`Otvoriť článok ${post.title}`)}">
                <div class="post-card__media">
                  <img class="post-card__image" src="${escapeAttr(post.image || '/zajo.png')}" alt="" loading="lazy" decoding="async" />
                </div>
                <h3 class="post-card__title">${escapeHtml(post.title)}</h3>
              </a>
            </article>`
          )
          .join('\n')}
      </div>
    </section>
  </main>`;
}

function aboutBody() {
  return `<main class="seo-fallback">
    <article>
      <nav><a href="/">Zajkológia</a> / O nás</nav>
      <p class="seo-fallback__muted">${escapeHtml(aboutContent.eyebrow)}</p>
      <h1>${escapeHtml(aboutContent.title)}</h1>
      <p><strong>${escapeHtml(aboutContent.lead)}</strong></p>
      <p>${escapeHtml(aboutContent.intro)}</p>
      <p>${escapeHtml(aboutContent.mission)}</p>
      <p>${escapeHtml(aboutContent.approach)}</p>
      <h2>Ako tvorím obsah</h2>
      <div class="seo-fallback__grid">
        ${aboutContent.process
          .map(
            (item) => `<section class="seo-fallback__card">
              <h3>${escapeHtml(item.title)}</h3>
              <p>${escapeHtml(item.text)}</p>
            </section>`
          )
          .join('\n')}
      </div>
      <h2>Vzdelávanie a certifikát</h2>
      <p>${escapeHtml(aboutContent.diploma)}</p>
      <p>${escapeHtml(aboutContent.certificate.title)} - ${escapeHtml(aboutContent.certificate.result)}, ${escapeHtml(aboutContent.certificate.issuer)}, ${escapeHtml(aboutContent.certificate.date)}.</p>
      <p><a href="${escapeAttr(aboutContent.certificate.pdfUrl)}">Zobraziť certifikát</a></p>
      <img src="${escapeAttr(aboutContent.certificate.previewImage)}" alt="${escapeAttr(`Certifikát ${aboutContent.certificate.title}`)}" loading="lazy" decoding="async" />
      <p>${escapeHtml(aboutContent.closing)}</p>
      <p><strong>${escapeHtml(aboutContent.disclaimer)}</strong></p>
    </article>
  </main>`;
}

function postBody(post) {
  const image = post.image ? `<img src="${escapeAttr(absoluteUrl(post.image))}" alt="${escapeAttr(post.title)}" loading="lazy" decoding="async" />` : '';
  const tocHeadings = selectTableOfContentsHeadings(extractMarkdownHeadings(post.content));
  const tocIcon = renderToStaticMarkup(React.createElement(Carrot, {
    className: 'article-toc__icon', size: 14, strokeWidth: 1.8,
    'aria-hidden': true, focusable: 'false',
  }));
  const tocHtml = tocHeadings.length
    ? `<nav class="seo-fallback__toc" aria-label="Obsah článku">
        <h2>Obsah článku</h2>
        <ul class="article-toc__list">${tocHeadings
          .map((heading) => `<li><a class="article-toc__link" href="#${escapeAttr(heading.id)}">${tocIcon}<span class="article-toc__text">${escapeHtml(heading.text)}</span></a></li>`)
          .join('')}</ul>
      </nav>`
    : '';
  const faqHtml =
    post.hasFaq && post.faqItems.length
      ? `<section><h2>Často kladené otázky</h2>${post.faqItems
          .map(
            (faq) => `<article class="seo-fallback__card">
              <h3>${escapeHtml(faq.question)}</h3>
              <p>${escapeHtml(faq.answer)}</p>
            </article>`
          )
          .join('\n')}</section>`
      : '';

  return `<main class="seo-fallback">
    <article>
      <nav><a href="/">Zajkológia</a> / ${post.category ? escapeHtml(post.category) : 'Článok'}</nav>
      <p class="seo-fallback__muted">${escapeHtml([post.category, post.date].filter(Boolean).join(' | '))}</p>
      <h1>${escapeHtml(post.title)}</h1>
      ${post.excerpt ? `<p><strong>${escapeHtml(post.excerpt)}</strong></p>` : ''}
      ${image}
      ${tocHtml}
      <div class="markdown-content">${markdownToHtml(post.content)}</div>
      ${faqHtml}
    </article>
  </main>`;
}

function productBody(product) {
  const page = product.productPage || {};
  const detailSections = page.detailSections || [];
  const galleryImage = absoluteUrl(product.heroImage || product.image);

  return `<main class="seo-fallback">
    <article>
      <nav><a href="/">Zajkológia</a> / Produkt</nav>
      <h1>${escapeHtml(product.name)}</h1>
      <p><strong>${escapeHtml(product.price)}</strong></p>
      <img src="${escapeAttr(galleryImage)}" alt="${escapeAttr(product.name)}" loading="lazy" decoding="async" />
      <p>${escapeHtml(page.lead || product.shortDescription || product.description)}</p>
      ${product.deliveryNote ? `<p>${escapeHtml(product.deliveryNote)}</p>` : ''}
      ${product.featureList?.length ? `<h2>Čo nájdeš vo vnútri</h2><ul>${product.featureList.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
      ${detailSections.length ? `<h2>${escapeHtml(page.contentTitle || 'Obsah produktu')}</h2>${detailSections
        .map(
          (section) => `<section class="seo-fallback__card">
            <h3>${escapeHtml(section.title)}</h3>
            <p>${escapeHtml(section.text || '')}</p>
          </section>`
        )
        .join('\n')}` : ''}
      ${page.closingText ? `<p>${escapeHtml(page.closingText)}</p>` : ''}
    </article>
  </main>`;
}

function termsBody() {
  return `<main class="seo-fallback">
    <article>
      <h1>Obchodné podmienky</h1>
      <p class="seo-fallback__muted">Posledná aktualizácia: 11. júna 2026</p>
      <section>
        <h2>Predávajúci</h2>
        <p>Predávajúci: <strong>Zajkologia</strong><br />Kontaktný e-mail: <a href="mailto:kontakt@zajkologia.com">kontakt@zajkologia.com</a></p>
      </section>
      <section>
        <h2>Produkt</h2>
        <p>Predávajúci ponúka digitálne produkty dodávané ako PDF príručky na e-mail uvedený zákazníkom v pokladni.</p>
      </section>
      <section>
        <h2>Cena a platba</h2>
        <p>Aktuálna cena produktu je zobrazená v pokladni Stripe pred odoslaním platby. Platba prebieha cez zabezpečenú pokladňu Stripe.</p>
      </section>
      <section>
        <h2>Dodanie digitálneho obsahu</h2>
        <p>PDF príručka je dodaná elektronicky na e-mail uvedený v pokladni po úspešnom potvrdení platby.</p>
      </section>
      <section>
        <h2>Súhlas s okamžitým dodaním a odstúpenie od zmluvy</h2>
        <p>Zákazník v pokladni potvrdzuje súhlas so začatím dodávania digitálneho obsahu pred uplynutím 14-dňovej lehoty na odstúpenie od zmluvy.</p>
      </section>
    </article>
  </main>`;
}

function adminBody() {
  return `<main class="seo-fallback">
    <h1>Admin</h1>
    <p>Načítavam administráciu Zajkológie.</p>
  </main>`;
}

async function writeRoute(routePath, html) {
  if (routePath === '/') {
    await writeFile(path.join(distDir, 'index.html'), html, 'utf8');
    return;
  }

  const cleanRoutePath = routePath.replace(/^\/+/, '');
  const routeDir = path.join(distDir, cleanRoutePath);
  await mkdir(routeDir, { recursive: true });
  await writeFile(path.join(routeDir, 'index.html'), html, 'utf8');

  const cleanHtmlPath = path.join(distDir, `${cleanRoutePath}.html`);
  await mkdir(path.dirname(cleanHtmlPath), { recursive: true });
  await writeFile(cleanHtmlPath, html, 'utf8');
}

async function writeSitemap(posts, products) {
  const urls = [
    { loc: routeUrl('/'), lastmod: BUILD_DATE },
    ...products.map((product) => ({
      loc: routeUrl(`/product/${product.slug}`),
      lastmod: BUILD_DATE,
    })),
    ...posts.map((post) => ({
      loc: routeUrl(`/post/${post.slug}`),
      lastmod: toSitemapDate(post.updatedAt || post.date),
    })),
    { loc: routeUrl('/o-nas'), lastmod: BUILD_DATE },
    { loc: routeUrl('/obchodne-podmienky'), lastmod: '2026-06-11' },
  ];

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (url) => `  <url>
    <loc>${escapeHtml(url.loc)}</loc>
    <lastmod>${escapeHtml(url.lastmod)}</lastmod>
  </url>`
  )
  .join('\n')}
</urlset>
`;

  await writeFile(path.join(distDir, 'sitemap.xml'), sitemap, 'utf8');
}

async function writeRobots() {
  await writeFile(
    path.join(distDir, 'robots.txt'),
    `User-agent: *
Allow: /
Disallow: /admin
Disallow: /checkout

Sitemap: ${routeUrl('/sitemap.xml')}
`,
    'utf8'
  );
}

async function writeSpaFallback() {
  await copyFile(path.join(distDir, 'index.html'), path.join(distDir, '404.html'));
}

async function verifySecurityMetadata() {
  const generatedIndex = await readFile(path.join(distDir, 'index.html'), 'utf8');
  const requiredFragments = [
    'http-equiv="Content-Security-Policy"',
    'https://js.stripe.com',
    'https://checkout.stripe.com',
    'https://link.com',
  ];

  for (const fragment of requiredFragments) {
    if (!generatedIndex.includes(fragment)) {
      throw new Error(`Generated index.html is missing required security metadata: ${fragment}`);
    }
  }
}

async function main() {
  const templateHtml = await readFile(path.join(distDir, 'index.html'), 'utf8');
  const headTags = extractHeadTags(templateHtml);

  if (!headTags.securityMetaTags) {
    throw new Error('Vite build output is missing the Content-Security-Policy meta tag.');
  }

  const [postsPayload, productsPayload] = await Promise.all([
    fetchJson('/api/posts'),
    fetchJson('/api/products'),
  ]);

  const posts = (postsPayload.posts || []).map(mapPost).filter((post) => post.slug && post.title);
  const products = mergeProducts(productsPayload.products || []);

  if (!posts.length) {
    throw new Error('SEO generation received no public posts.');
  }

  if (!products.length) {
    throw new Error('SEO generation received no products.');
  }

  await writeRoute(
    '/',
    renderPage(
      templateHtml,
      headTags,
      {
        title: HOME_TITLE,
        description: HOME_DESCRIPTION,
        canonical: routeUrl('/'),
        image: DEFAULT_IMAGE,
        type: 'website',
        jsonLd: [organizationSchema(), websiteSchema()],
      },
      homeBody(posts, products)
    )
  );

  for (const post of posts) {
    const canonical = routeUrl(`/post/${post.slug}`);
    const image = absoluteUrl(post.image);
    const description = textSnippet(post.excerpt || post.content);
    const jsonLd = [
      articleSchema(post, canonical, image),
      breadcrumbSchema([
        { name: 'Zajkológia', url: routeUrl('/') },
        { name: post.title, url: canonical },
      ]),
    ];

    if (post.hasFaq && post.faqItems.length) {
      jsonLd.push(faqSchema(post.faqItems));
    }

    await writeRoute(
      `/post/${post.slug}`,
      renderPage(
        templateHtml,
        headTags,
        {
          title: `${post.title} | Zajkológia`,
          description,
          canonical,
          image,
          type: 'article',
          extraMeta: post.date
            ? [`<meta property="article:published_time" content="${escapeAttr(post.date)}" />`]
            : [],
          jsonLd,
        },
        postBody(post)
      )
    );
  }

  for (const product of products) {
    const canonical = routeUrl(`/product/${product.slug}`);
    const image = absoluteUrl(product.heroImage || product.image);
    const description = textSnippet(product.shortDescription || product.description);
    const pageHtml = renderPage(
      templateHtml,
      headTags,
      {
        title: `${product.name} | Zajkológia`,
        description,
        canonical,
        image,
        type: 'product',
        jsonLd: [
          productSchema(product, canonical, image),
          breadcrumbSchema([
            { name: 'Zajkológia', url: routeUrl('/') },
            { name: product.name, url: canonical },
          ]),
        ],
      },
      productBody(product)
    );

    if (pageHtml.includes('Cena v pokladni')) {
      throw new Error(`Product page still contains placeholder price for ${product.slug}`);
    }

    await writeRoute(`/product/${product.slug}`, pageHtml);
  }

  await writeRoute(
    '/o-nas',
    renderPage(
      templateHtml,
      headTags,
      {
        title: ABOUT_TITLE,
        description: ABOUT_DESCRIPTION,
        canonical: routeUrl('/o-nas'),
        image: DEFAULT_IMAGE,
        type: 'profile',
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'AboutPage',
            name: aboutContent.title,
            description: ABOUT_DESCRIPTION,
            url: routeUrl('/o-nas'),
            inLanguage: 'sk-SK',
            mainEntity: {
              '@type': 'Person',
              name: 'Stanka',
              description: aboutContent.lead,
            },
          },
          breadcrumbSchema([
            { name: 'Zajkológia', url: routeUrl('/') },
            { name: 'O nás', url: routeUrl('/o-nas') },
          ]),
        ],
      },
      aboutBody()
    )
  );

  await writeRoute(
    '/obchodne-podmienky',
    renderPage(
      templateHtml,
      headTags,
      {
        title: TERMS_TITLE,
        description: TERMS_DESCRIPTION,
        canonical: routeUrl('/obchodne-podmienky'),
        image: DEFAULT_IMAGE,
        type: 'website',
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            name: 'Obchodné podmienky',
            url: routeUrl('/obchodne-podmienky'),
            inLanguage: 'sk-SK',
          },
          breadcrumbSchema([
            { name: 'Zajkológia', url: routeUrl('/') },
            { name: 'Obchodné podmienky', url: routeUrl('/obchodne-podmienky') },
          ]),
        ],
      },
      termsBody()
    )
  );

  // The cart contents belong to the visitor's browser. Only its shell is static.
  await writeRoute(
    '/cart',
    renderPage(
      templateHtml,
      headTags,
      {
        title: 'Košík | Zajkológia',
        description: 'Nákupný košík Zajkológie.',
        canonical: routeUrl('/cart'),
        extraMeta: ['<meta name="robots" content="noindex" />'],
      },
      '<main class="seo-fallback"><h1>Košík</h1><p>Načítavam košík…</p></main>'
    )
  );

  // Serve a direct inbox visit with the admin shell, including its noindex policy.
  const adminRoutes = ['/admin'];
  if (process.env.VITE_CHAT_ENABLED !== 'false') adminRoutes.push('/admin/chat');
  for (const route of adminRoutes) {
    await writeRoute(
      route,
      renderPage(
        templateHtml,
        headTags,
        {
          chat: route === '/admin/chat',
          title: route === '/admin/chat' ? 'Zajkológia Chat' : ADMIN_TITLE,
          description: ADMIN_DESCRIPTION,
          canonical: routeUrl(route),
          image: DEFAULT_IMAGE,
          type: 'website',
          extraMeta: ['<meta name="robots" content="noindex,nofollow" />'],
        },
        adminBody()
      )
    );
  }

  await writeSitemap(posts, products);
  await writeRobots();
  await writeSpaFallback();
  await verifySecurityMetadata();

  console.log(
    `Generated SEO pages for ${posts.length} posts and ${products.length} products from ${API_BASE_URL}`
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
