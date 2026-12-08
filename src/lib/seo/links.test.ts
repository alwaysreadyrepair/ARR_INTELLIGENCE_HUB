import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractLinks, linkGraph, urlKey } from './links.ts';

const SITE = 'alwaysreadyrepair.com';
const HOME = 'https://www.alwaysreadyrepair.com/';

test('extractLinks resolves, dedupes, drops internal queries and splits internal from external links', () => {
  const html = `<body>
    <a href="/about">About</a><a href="/about/">About again</a><a href="https://alwaysreadyrepair.com/services#top">Services</a>
    <a href="contact-us?ref=nav">Contact</a><a href="tel:7085771234">Call</a><a href="mailto:x@y.com">Mail</a><a href="#top">Top</a>
    <a href="javascript:void(0)">JS</a><a href="/files/brochure.pdf">PDF</a><a href="https://arrhvac.schedule.online/" target="_blank">Book</a>
    <a href="https://www.facebook.com/arr">  </a><a href="/reviews"><img src="r.png" alt=""></a><a href="/shop" aria-label="Shop"></a>
    <a href="/financing"><img src="f.png" alt="Financing"></a>
  </body>`;
  const links = extractLinks(html, 'https://www.alwaysreadyrepair.com/services/heating', SITE);
  assert.deepEqual(links.internal.map(urlKey), [
    'alwaysreadyrepair.com/about', 'alwaysreadyrepair.com/services', 'alwaysreadyrepair.com/services/contact-us',
    'alwaysreadyrepair.com/reviews', 'alwaysreadyrepair.com/shop', 'alwaysreadyrepair.com/financing'
  ]);
  assert.deepEqual(links.paged, ['https://www.alwaysreadyrepair.com/services/contact-us?ref=nav'], 'kept with its query, to fetch for links');
  assert.deepEqual(links.external, ['https://arrhvac.schedule.online/', 'https://www.facebook.com/arr']);
  assert.equal(links.emptyAnchors, 2, 'whitespace-only text and an image with empty alt; aria-label and alt text count as anchors');
});

test('urlKey ignores protocol, www, trailing slash and fragment but keeps the query', () => {
  assert.equal(urlKey('http://WWW.AlwaysReadyRepair.com/About/#team'), 'alwaysreadyrepair.com/About');
  assert.equal(urlKey('https://alwaysreadyrepair.com/?a=1'), 'alwaysreadyrepair.com?a=1');
});

test('linkGraph counts distinct linking pages and flags orphan, one-link and unlisted pages', () => {
  const page = (url: string, internal: string[], status = 200) => ({ url, status, links: { internal, external: [], paged: [], emptyAnchors: 0 } });
  const graph = linkGraph([
    page(HOME, [`${HOME}a`, `${HOME}b`, `${HOME}a`, HOME]),
    page(`${HOME}a`, [`${HOME}b`, `${HOME}d`, `${HOME}a`]),
    page(`${HOME}b`, [HOME]),
    page(`${HOME}c`, []),
    page(`${HOME}d`, [])
  ], { home: HOME, sitemap: new Set([HOME, `${HOME}a`, `${HOME}b`, `${HOME}c`].map(urlKey)), external: new Map() });
  assert.equal(graph.get(`${HOME}b`)!.inlinks, 2);
  assert.equal(graph.get(`${HOME}a`)!.inlinks, 1, 'its own self-link does not count');
  assert.deepEqual(graph.get(HOME)!.issues, [], 'the homepage is never an orphan');
  assert.deepEqual(graph.get(`${HOME}a`)!.issues.map((i) => i.code), ['one-inlink']);
  assert.deepEqual(graph.get(`${HOME}c`)!.issues.map((i) => i.code), ['orphan-page']);
  assert.deepEqual(graph.get(`${HOME}d`)!.issues.map((i) => i.code).sort(), ['not-in-sitemap', 'one-inlink']);
  assert.equal(graph.get(`${HOME}d`)!.inSitemap, false);
});

test('linkGraph flags links to broken, redirecting and dead external URLs on the linking page', () => {
  const graph = linkGraph([
    { url: HOME, status: 200, links: { internal: [`${HOME}gone`, `${HOME}old`, `${HOME}uncrawled`], external: ['https://dead.example/', 'https://blocked.example/', 'https://ok.example/'], paged: [], emptyAnchors: 3 } },
    { url: `${HOME}gone`, status: 404, links: null },
    { url: `${HOME}old`, status: 301, links: null }
  ], {
    home: HOME, sitemap: new Set([urlKey(HOME)]),
    external: new Map([['https://dead.example/', 404], ['https://blocked.example/', 403], ['https://ok.example/', 200]])
  });
  const issues = graph.get(HOME)!.issues;
  assert.deepEqual(issues.map((i) => i.code), ['broken-internal-link', 'link-to-redirect', 'broken-external-link', 'links-no-anchor']);
  assert.match(issues[0]!.message, /\/gone \(404\)/);
  assert.match(issues[2]!.message, /dead\.example/);
  assert.doesNotMatch(issues[2]!.message, /blocked/, '403 often means bots are refused, not that the page is gone');
  assert.deepEqual(graph.get(`${HOME}gone`)!.issues, [], 'error and redirect pages get no link-structure findings of their own');
});
