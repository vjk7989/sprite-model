// Static checks of the blog-style page (AC3). Plain JS: see note in build.test.js (no @types/node for tsc).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const css = readFileSync(join(root, 'src', 'style.css'), 'utf8');
const mainTs = readFileSync(join(root, 'src', 'main.ts'), 'utf8');
// visible text, tags stripped and whitespace collapsed (so phrases split over lines still match)
const text = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('page structure', () => {
  const order = [
    ['hero', /<header\b[^>]*class="[^"]*\bhero\b/],
    ['sandbox', /<section\b[^>]*id="sandbox"/],
    ['what it tells you', /<section\b[^>]*id="output"/],
    ['original vs best + benchmark', /<section\b[^>]*id="edit"/],
    ['privacy', /<section\b[^>]*id="privacy"/],
    ['run it yourself', /<section\b[^>]*id="run"/],
    ['footer', /<footer\b/],
  ];

  it('has exactly the 7 blocks, each once, in the required order', () => {
    const pos = order.map(([name, re]) => {
      const all = [...html.matchAll(new RegExp(re.source, 'g'))];
      expect(all.length, `${name} occurs once`).toBe(1);
      return all[0].index;
    });
    for (let i = 1; i < pos.length; i++) {
      expect(pos[i], `${order[i][0]} after ${order[i - 1][0]}`).toBeGreaterThan(pos[i - 1]);
    }
    // no stray extra <section> beyond the 5 listed
    expect([...html.matchAll(/<section\b/g)].length).toBe(5);
  });

  it('section headings match the topics', () => {
    const h = (id) => (html.match(new RegExp(`<section\\b[^>]*id="${id}"[\\s\\S]*?<h2>([\\s\\S]*?)</h2>`)) || [])[1] || '';
    expect(h('output')).toMatch(/what it tells you/i);
    expect(h('edit')).toMatch(/original vs best/i);
    expect(h('privacy')).toMatch(/privacy/i);
    expect(h('run')).toMatch(/run it yourself/i);
    for (const gone of ['python', 'decide', 'pairing', 'built']) expect(html.includes(`id="${gone}"`), gone).toBe(false);
  });

  it('every table-of-contents link points at an existing id', () => {
    const toc = (html.match(/<nav class="toc"[\s\S]*?<\/nav>/) || [''])[0];
    const links = [...toc.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const id of links) expect(html.includes(`id="${id}"`), id).toBe(true);
  });
});

describe('benchmark table (our edit)', () => {
  const edit = (html.match(/<section\b[^>]*id="edit"[\s\S]*?<\/section>/) || [''])[0];
  const rows = [...edit.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) =>
    [...m[1].matchAll(/<t[dh]>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1].trim()));

  it.each([
    ['0.491', '0.547'], ['0.364', '0.484'], ['0.495', '0.455'],
    ['0.391', '0.335'], ['0.358', '0.365'], ['0.98', '0.63'],
  ])('a row has Original %s and Best %s (same row, that order)', (a, b) => {
    const hit = rows.find((r) => r[1] === a && r[2]?.startsWith(b));
    expect(hit, `row with ${a} / ${b}`).toBeTruthy();
  });

  it('yes-rate row is labelled as such', () => {
    expect(rows.find((r) => /yes-rate/i.test(r[0]))?.slice(1, 3).map((s) => s.slice(0, 4))).toEqual(['0.98', '0.63']);
  });

  it('header row names Original then Best', () => {
    expect(rows[0].slice(1)).toEqual(['Original', 'Best']);
  });
});

describe('footer and attribution', () => {
  const footer = (html.match(/<footer\b[\s\S]*?<\/footer>/) || [''])[0];
  const outside = html.replace(footer, '');
  it('footer carries the single credit line and links NOTICE', () => {
    expect(footer).toMatch(/Built on the open Apache-2\.0 Mirage model and runtime by Cactus Compute/);
    expect(footer).toMatch(/href="\.\/NOTICE\.txt"/);
    expect(footer).not.toMatch(/not affiliated|Ndubuaku/i);
  });
  it('public/NOTICE.txt and LICENSE.txt exist', () => {
    expect(existsSync(join(root, 'public', 'NOTICE.txt'))).toBe(true);
    expect(existsSync(join(root, 'public', 'LICENSE.txt'))).toBe(true);
  });
  it('no "Cactus" or "Mirage" outside the footer (html or visible main.ts strings)', () => {
    expect(outside).not.toMatch(/cactus|mirage/i);
    const strings = [...mainTs.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2])
      .filter((t) => !/cactus\/|\.cact|cactus_|sprite-model-v1/.test(t));
    for (const t of strings) expect(t, t).not.toMatch(/cactus|mirage/i);
  });
  it('dropped research claims are gone', () => {
    for (const c of ['51.3', 'Galaxy', '306', 'Qwen', 'Python']) expect(text.includes(c), c).toBe(false);
  });
});

describe('no Cactus branding assets', () => {
  it('index.html has no <img>, <svg>, icon link or picture element referencing an asset', () => {
    expect(html).not.toMatch(/<svg\b/i);
    expect(html).not.toMatch(/<picture\b/i);
    for (const m of html.matchAll(/<img\b[^>]*>/gi)) expect(m[0], 'img with src').not.toMatch(/\bsrc=/i);
    for (const m of html.matchAll(/<link\b[^>]*>/gi)) expect(m[0]).not.toMatch(/rel="[^"]*icon/i);
    expect(html).not.toMatch(/logo/i);
  });
  it('CSS does not load any image (url(...))', () => {
    expect(css).not.toMatch(/url\(/i);
  });
  it('public/ contains no logo-like file; only samples are images', () => {
    const files = walk(join(root, 'public')).map((p) => relative(join(root, 'public'), p).replace(/\\/g, '/'));
    for (const f of files) {
      expect(f, f).not.toMatch(/logo|brand|icon/i);
      if (/\.(png|svg|jpe?g|gif|webp|ico|avif)$/i.test(f)) expect(f, f).toMatch(/^samples\//);
    }
  });
});

describe('no sentences copied from the Cactus post', () => {
  it.each([
    'Runs Locally In Your Browser',
    'Start the camera or upload an image.',
    'The scene description will appear here.',
    'Each part answers a different question about the same image',
    'On-device intelligence on any hardware',
  ])('"%s" does not appear (case-insensitive) in index.html or main.ts', (phrase) => {
    const p = phrase.toLowerCase();
    expect(text.toLowerCase().includes(p), 'index.html visible text').toBe(false);
    expect(html.toLowerCase().includes(p), 'index.html source').toBe(false);
    expect(mainTs.toLowerCase().includes(p), 'src/main.ts').toBe(false);
  });
});
