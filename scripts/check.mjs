// Checks the built site (run `npm run check`, which builds first):
//  1. no page loads anything from another site (scripts, styles, images, fonts, frames);
//     plain links out (<a href>) are fine
//  2. every page has a title, a description and one <h1>
//  3. the pages the Lively Worlds app opens link only to each other and to email (Kids Category)
//  4. the Worker picks the newest episode from the channel feed correctly
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { additions, newAddress, newestFromFeed, parseFeed, readAnswers } from '../src/worker.js';

const DIST = new URL('../dist/', import.meta.url).pathname;
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
let problems = 0;
const fail = (msg) => { problems++; console.error('FAIL', msg); };

for (const file of walk(DIST)) {
  if (file.endsWith('.html')) {
    const html = readFileSync(file, 'utf8');
    const rel = file.slice(DIST.length);
    for (const m of html.matchAll(/<(script|link|img|iframe|source|video|audio|embed|object)\b[^>]*?\b(src|href|srcset|data)="([^"]+)"/gi)) {
      if (/rel="canonical"/.test(m[0])) continue; // the page's own address, not a download
      if (/^(https?:)?\/\//i.test(m[3])) fail(`${rel}: <${m[1]}> loads ${m[3]}`);
    }
    if (/style="/i.test(html) || /<style\b/i.test(html)) fail(`${rel}: inline styles are blocked by the security policy`);
    if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail(`${rel}: inline scripts are blocked by the security policy`);
    if (rel.startsWith('studio/')) continue; // the old app pages, kept unchanged
    if (!/<title>[^<]+<\/title>/.test(html)) fail(`${rel}: no <title>`);
    if (!/<meta name="description" content="[^"]+">/.test(html)) fail(`${rel}: no description`);
    if ((html.match(/<h1\b/g) || []).length !== 1) fail(`${rel}: needs exactly one <h1>`);
  }
  if (file.endsWith('.css')) {
    const css = readFileSync(file, 'utf8');
    for (const m of css.matchAll(/url\(\s*["']?([^"')]+)/g)) {
      if (/^(https?:)?\/\//i.test(m[1])) fail(`${file}: loads ${m[1]}`);
    }
    if (/@import/.test(css)) fail(`${file}: @import`);
  }
}

// The Lively Worlds app opens these pages behind its grown-up gate. Apple's Kids Category rules
// want no way from there to other sites (YouTube, Instagram, a shop) or the rest of this site.
const APP_PAGES = ['/livelyworlds/privacy', '/livelyworlds/support'];
for (const path of APP_PAGES) {
  const html = readFileSync(join(DIST, `${path.slice(1)}.html`), 'utf8');
  if (!/class="logo"/.test(html) || /<a class="logo"/.test(html)) fail(`${path}: needs "chrome: app" (no site menu or links out)`);
  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)) {
    const href = m[1];
    if (!(href.startsWith('mailto:') || href.startsWith('#') || APP_PAGES.includes(href.replace(/#.*$/, '')))) {
      fail(`${path}: links to ${href}; the app's pages may link only to each other and to email`);
    }
  }
  if (/(echopals|livelyworlds)\.venuandvena\.com|workers\.dev/i.test(html)) fail(`${path}: mentions the web app's address`);
}

// The sitemap lists every page Google should index, and no page that says noindex.
const sitemap = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
const inSitemap = [...sitemap.matchAll(/<loc>https:\/\/venuandvena\.com([^<]*)<\/loc>/g)].map((m) => m[1]);
for (const must of ['/', '/videos', '/apps', '/about', '/feedback', '/livelyworlds', '/livelyworlds/privacy', '/livelyworlds/support']) {
  if (!inSitemap.includes(must)) fail(`sitemap.xml: missing ${must}`);
}
for (const path of inSitemap) {
  const file = join(DIST, path === '/' ? 'index.html' : `${path.slice(1)}.html`);
  let html = '';
  try { html = readFileSync(file, 'utf8'); } catch { fail(`sitemap.xml: ${path} has no page`); continue; }
  if (/name="robots" content="noindex"/.test(html)) fail(`sitemap.xml: ${path} is noindex`);
}
if (!/^Sitemap: https:\/\/venuandvena\.com\/sitemap\.xml$/m.test(readFileSync(join(DIST, 'robots.txt'), 'utf8'))) fail('robots.txt: no Sitemap line');

// The old addresses are in released app versions: each must go to a page that exists.
for (const [old, now] of [['/echopals', '/livelyworlds'], ['/echopals/', '/livelyworlds'], ['/echopals/privacy', '/livelyworlds/privacy'],
  ['/echopals/support', '/livelyworlds/support'], ['/echopals/support.html', '/livelyworlds/support']]) {
  assert.equal(newAddress(old), now);
  assert.ok(inSitemap.includes(now));
}
for (const other of ['/', '/livelyworlds', '/echopalsx', '/echopals/other']) assert.equal(newAddress(other), null);

const feed = `<feed><entry><yt:videoId>AAAAAAAAAAA</yt:videoId><title>Hop! | Venu &amp; Vena #Shorts</title><published>2026-11-25T06:30:00+00:00</published></entry>
<entry><yt:videoId>4tEcUF1olMw</yt:videoId><title>Bug Hunt: Garden Bugs for Kids | Animal Friends with Venu &amp; Vena | Episode 6</title><published>2026-11-24T11:30:00+00:00</published></entry></feed>`;
assert.deepEqual(newestFromFeed(feed), {
  id: '4tEcUF1olMw', title: 'Bug Hunt: Garden Bugs for Kids', series: 'Animal Friends', published: '2026-11-24',
});
assert.equal(newestFromFeed('<feed></feed>'), null);
const catalogue = { series: [{ slug: 'animal-friends', name: 'Animal Friends', episodes: [] }], shorts: [] };
const added = additions(parseFeed(feed), catalogue);
assert.deepEqual(added.series['animal-friends'].map((e) => e.id), ['4tEcUF1olMw']);
assert.deepEqual(added.shorts.map((e) => e.id), ['AAAAAAAAAAA']);
catalogue.series[0].episodes.push({ id: '4tEcUF1olMw' });
assert.equal(additions(parseFeed(feed), catalogue).series['animal-friends'], undefined);

// Feedback: only known choices are kept, text is capped, an empty form keeps nothing.
const form = (pairs) => {
  const f = new FormData();
  for (const [k, v] of pairs) f.append(k, v);
  return f;
};
assert.equal(readAnswers(form([])), null);
assert.equal(readAnswers(form([['email', 'a@b.co'], ['age', 'seven']])), null);
const row = readAnswers(form([['age', '4'], ['series', 'Shapes'], ['series', 'Hacked'], ['series', 'Colours'],
  ['enjoy', '9'], ['liked', 'x'.repeat(3000)], ['email', 'not an email']]));
assert.equal(row.age, '4');
assert.equal(row.series, 'Shapes, Colours');
assert.equal(row.enjoy, null);
assert.equal(row.liked.length, 2000);
assert.equal(row.email, null);
assert.equal(readAnswers(form([['next', ' Dinosaurs! '], ['email', 'mum@example.com']])).email, 'mum@example.com');

if (problems) process.exit(1);
console.log('check passed');
