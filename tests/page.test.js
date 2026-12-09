// Static checks of the blog-style page (AC3). Plain JS: see note in build.test.js (no @types/node for tsc).
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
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
    ['what you get back', /<section\b[^>]*id="output"/],
    ['python', /<section\b[^>]*id="python"/],
    ['decide', /<section\b[^>]*id="decide"/],
    ['text model', /<section\b[^>]*id="pairing"/],
    ['how it is built', /<section\b[^>]*id="built"/],
    ['our edit + benchmark', /<section\b[^>]*id="edit"/],
    ['deploy', /<section\b[^>]*id="app"/],
    ['footer', /<footer\b/],
  ];

  it('has exactly the 10 sections, each once, in the required order', () => {
    const pos = order.map(([name, re]) => {
      const all = [...html.matchAll(new RegExp(re.source, 'g'))];
      expect(all.length, `${name} occurs once`).toBe(1);
      return all[0].index;
    });
    for (let i = 1; i < pos.length; i++) {
      expect(pos[i], `${order[i][0]} after ${order[i - 1][0]}`).toBeGreaterThan(pos[i - 1]);
    }
    // no stray extra <section> beyond the 8 listed
    expect([...html.matchAll(/<section\b/g)].length).toBe(8);
  });

  it('section headings match the topics', () => {
    const h = (id) => (html.match(new RegExp(`<section\\b[^>]*id="${id}"[\\s\\S]*?<h2>([\\s\\S]*?)</h2>`)) || [])[1] || '';
    expect(h('output')).toMatch(/what you get back/i);
    expect(h('python')).toMatch(/python/i);
    expect(h('decide')).toMatch(/decide/i);
    expect(h('pairing')).toMatch(/text model/i);
    expect(h('built')).toMatch(/built/i);
    expect(h('edit')).toMatch(/edit/i);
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
  it('says "not affiliated" and credits Cactus Compute + the authors', () => {
    expect(footer).toMatch(/not affiliated/i);
    expect(footer).toMatch(/Cactus Compute/);
    expect(footer).toMatch(/Apache-2\.0/);
    expect(footer).toMatch(/Ndubuaku/);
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
