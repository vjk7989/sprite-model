// T11.1 / ADR-020 rebrand edge cases: brand names only in the single footer credit, NOTICE/LICENSE
// shipped, dropped research claims gone. Plain JS: see note in build.test.js (no @types/node for tsc).
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildPrivate, root } from './helpers/browser.js';

const BRAND = /cactus|mirage/i;
const html = readFileSync(join(root, 'index.html'), 'utf8');
const mainTs = readFileSync(join(root, 'src', 'main.ts'), 'utf8');
const css = readFileSync(join(root, 'src', 'style.css'), 'utf8');
const notice = readFileSync(join(root, 'public', 'NOTICE.txt'), 'utf8');
const license = readFileSync(join(root, 'public', 'LICENSE.txt'), 'utf8');

/** Decodes numeric and the common named entities, so "C&#97;ctus" cannot slip past. */
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const visible = (h) => decode(h.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const footerOf = (h) => (h.match(/<footer\b[\s\S]*?<\/footer>/i) || [''])[0];
const attrs = (h, names) => [...h.matchAll(new RegExp(`\\s(${names})\\s*=\\s*(["'])([\\s\\S]*?)\\2`, 'gi'))]
  .map((m) => ({ name: m[1], value: decode(m[3]) }));

// Code tokens the user never sees (runtime file names, C entry points, worker message key).
const CODE_TOKENS = /\bcactus(?:_\w+|\.(?:js|wasm)\b|\/)|\bcactusBase\b|\bcreateCactus\b|\.cact\b/g;
const CLAIMS = [
  ['51.3', /51\.3/], ['74 ms', /\b74\s*ms\b/i], ['107 ms', /\b107\s*ms\b/i], ['306', /\b306\b/],
  ['Qwen', /qwen/i], ['Galaxy', /galaxy/i], ['S26', /\bS26\b/i], ['HConvGLU', /hconv\s*glu/i], ['engram', /engram/i],
];

describe('AC1 brand names only in the footer credit (source)', () => {
  const footer = footerOf(html);
  const outside = html.replace(footer, '');

  it('the footer exists exactly once and holds exactly one brand-bearing line', () => {
    expect([...html.matchAll(/<footer\b/gi)].length).toBe(1);
    const lines = footer.split(/\r?\n/).filter((l) => BRAND.test(decode(l)));
    expect(lines.length, lines.join('\n')).toBe(1);
    expect([...footer.matchAll(/<p\b/gi)].length).toBe(1);
  });

  it('visible text outside the footer has no brand, in any case or entity-encoded', () => {
    const t = visible(outside);
    expect(t.length).toBeGreaterThan(200); // sanity: the extraction did see the page
    expect(t).not.toMatch(BRAND);
    expect(decode(outside)).not.toMatch(BRAND); // also comments, ids, classes, hrefs
  });

  it('<title> has no brand and is not empty', () => {
    const titles = [...html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map((m) => decode(m[1]).trim());
    expect(titles.length).toBe(1);
    expect(titles[0]).toMatch(/Sprite Model/);
    expect(titles[0]).not.toMatch(BRAND);
  });

  it('no <meta> tag (any name/property/content) carries a brand', () => {
    const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => decode(m[0]));
    expect(metas.length).toBeGreaterThan(0);
    for (const m of metas) expect(m, m).not.toMatch(BRAND);
  });

  it('no alt / aria-* / title / placeholder / label attribute anywhere carries a brand (footer included)', () => {
    for (const a of attrs(html, 'alt|aria-[\\w-]+|title|placeholder|label|value')) expect(a.value, a.name).not.toMatch(BRAND);
  });

  it('main.ts sets no brand in user-facing DOM text or attributes', () => {
    const strings = [...mainTs.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2].replace(CODE_TOKENS, ''));
    expect(strings.length).toBeGreaterThan(20);
    for (const s of strings) expect(s, s).not.toMatch(BRAND);
  });

  it('style.css has no brand (no content: "..." strings, class names, comments)', () => {
    expect(css).not.toMatch(BRAND);
  });

  it('README may mention the upstream names (informational, no constraint)', () => {
    expect(existsSync(join(root, 'README.md'))).toBe(true);
  });
});

describe('AC3 dropped research claims are absent (source, whole file incl. footer)', () => {
  const t = visible(html);
  it.each(CLAIMS)('"%s" not in index.html text or source, main.ts or style.css', (_, re) => {
    expect(t).not.toMatch(re);
    expect(decode(html)).not.toMatch(re);
    expect(mainTs).not.toMatch(re);
    expect(css).not.toMatch(re);
  });
  it('boundary: the regexes still catch spacing/nbsp variants and spare near-misses', () => {
    const re = (n) => CLAIMS.find((c) => c[0] === n)[1];
    expect(visible('74&nbsp;ms')).toMatch(re('74 ms'));
    expect('74ms').toMatch(re('74 ms'));
    expect('174 ms').not.toMatch(re('74 ms'));
    expect('300 new images').not.toMatch(re('306'));
    expect('3060').not.toMatch(re('306'));
    expect('HConv-GLU'.replace('-', ' ')).toMatch(re('HConvGLU'));
  });
});

describe('AC2 NOTICE and LICENSE (source)', () => {
  it('NOTICE.txt carries the Apache attribution for the third-party model/runtime', () => {
    expect(notice).toMatch(/Apache[- ]?(License,? )?2\.0/i);
    expect(notice).toMatch(/Copyright\s+Cactus Compute/);
    expect(notice).toMatch(/MODIFIED/); // modified files must carry a change notice (Apache 2.0 sec. 4b)
  });
  it('LICENSE.txt is the full Apache License 2.0 text, not a stub', () => {
    expect(license).toMatch(/Apache License\s+Version 2\.0, January 2004/);
    expect(license).toMatch(/TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
    expect(license).toMatch(/END OF TERMS AND CONDITIONS/);
    expect(license.length).toBeGreaterThan(9000);
  });
  it('footer link is relative (works under a subpath) and points at NOTICE.txt', () => {
    const hrefs = [...footerOf(html).matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
    expect(hrefs).toContain('./NOTICE.txt');
    for (const h of hrefs) expect(h.startsWith('/'), h).toBe(false);
  });
});

describe('built site (private build)', () => {
  let out;
  beforeAll(() => { out = buildPrivate('sprite-rebrand-dist-'); }, 240_000);
  afterAll(() => { if (out) rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });

  const read = (p) => readFileSync(join(out, p), 'utf8');
  const assets = () => readdirSync(join(out, 'assets')).filter((f) => /\.(js|css)$/.test(f));

  it('AC2 dist/NOTICE.txt and dist/LICENSE.txt exist and equal the public/ copies', () => {
    expect(existsSync(join(out, 'NOTICE.txt'))).toBe(true);
    expect(existsSync(join(out, 'LICENSE.txt'))).toBe(true);
    expect(read('NOTICE.txt')).toBe(notice);
    expect(read('LICENSE.txt')).toBe(license);
    expect(read('NOTICE.txt')).toMatch(/Copyright\s+Cactus Compute, licensed under Apache-2\.0/);
    expect(read('LICENSE.txt')).toMatch(/Apache License\s+Version 2\.0/);
  });

  it('AC2 dist footer link resolves to the shipped NOTICE.txt', () => {
    const footer = footerOf(read('index.html'));
    const href = (footer.match(/href\s*=\s*["']([^"']*NOTICE[^"']*)["']/i) || [])[1];
    expect(href).toBe('./NOTICE.txt');
    expect(existsSync(resolve(out, href))).toBe(true);
  });

  it('AC1 dist/index.html: brand only in the footer; title/meta/attributes clean', () => {
    const h = read('index.html');
    const footer = footerOf(h);
    expect(footer).toMatch(BRAND);
    expect(visible(h.replace(footer, ''))).not.toMatch(BRAND);
    for (const m of h.matchAll(/<(title|meta)\b[\s\S]*?>/gi)) expect(m[0]).not.toMatch(BRAND);
    expect((h.match(/<title>([\s\S]*?)<\/title>/) || [])[1]).not.toMatch(BRAND);
    for (const a of attrs(h, 'alt|aria-[\\w-]+|title|placeholder')) expect(a.value, a.name).not.toMatch(BRAND);
  });

  it('AC1 dist assets: JS has no brand outside code tokens, CSS has none at all', () => {
    const files = assets();
    expect(files.some((f) => f.endsWith('.js'))).toBe(true);
    expect(files.some((f) => f.endsWith('.css'))).toBe(true);
    for (const f of files) {
      const src = read(join('assets', f));
      if (f.endsWith('.css')) { expect(src, f).not.toMatch(BRAND); continue; }
      const leftover = src.replace(CODE_TOKENS, '');
      const hit = leftover.match(/.{0,40}(cactus|mirage).{0,40}/i);
      expect(hit?.[0], `${f}: ${hit?.[0]}`).toBeUndefined();
    }
  });

  it('AC3 dist html and asset strings carry none of the dropped claims', () => {
    const h = read('index.html');
    const strings = assets().flatMap((f) => [...read(join('assets', f)).matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]));
    for (const [name, re] of CLAIMS) {
      expect(visible(h), name).not.toMatch(re);
      for (const s of strings) expect(s, `${name} in "${s.slice(0, 60)}"`).not.toMatch(re);
    }
  });

  it('AC2 footer credit text survives the build verbatim, once', () => {
    const t = visible(read('index.html'));
    expect([...t.matchAll(/Built on the open Apache-2\.0 Mirage model and runtime by Cactus Compute/g)].length).toBe(1);
  });
});
