// Plain JS (not .ts): `npm run build` runs `tsc --noEmit` over tests/ with `types: []`
// and there is no @types/node, so Node-API tests live in .js files tsc does not check.
import { describe, expect, it, beforeAll } from 'vitest';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const pub = join(root, 'public');

describe('build output works under a subpath', () => {
  beforeAll(() => {
    execSync('npm run build', { cwd: root, stdio: 'pipe', env: { ...process.env } });
  }, 180_000);

  it('dist/index.html has no root-absolute asset URLs', () => {
    const html = readFileSync(join(dist, 'index.html'), 'utf8');
    // asset URLs only (<script src>, <link href>); page anchors and external links are content
    const urls = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      expect(u.startsWith('/'), `absolute URL: ${u}`).toBe(false);
      expect(/^https?:/.test(u), `external URL: ${u}`).toBe(false);
    }
    expect(urls.some((u) => /^\.\/assets\/.+\.js$/.test(u))).toBe(true);
    // every referenced file exists in dist
    for (const u of urls) expect(existsSync(join(dist, u)), u).toBe(true);
  });

  it.each([
    'cactus/cactus.js',
    'cactus/cactus.wasm',
    'models/original.cact',
    'models/best.cact',
  ])('dist/%s exists with the same byte size as public/', (rel) => {
    const d = join(dist, rel);
    expect(existsSync(d)).toBe(true);
    expect(statSync(d).size).toBe(statSync(join(pub, rel)).size);
    expect(statSync(d).size).toBeGreaterThan(0);
  });

  it('dist/samples contains every public sample with the same size', () => {
    const want = readdirSync(join(pub, 'samples'));
    expect(want.length).toBeGreaterThan(0);
    for (const f of want) {
      expect(statSync(join(dist, 'samples', f)).size).toBe(statSync(join(pub, 'samples', f)).size);
    }
  });

  it('worker bundle uses the base passed from main, no hard-coded "/cactus/" root', () => {
    const assets = readdirSync(join(dist, 'assets'));
    const workerFile = assets.find((f) => /^worker-.*\.js$/.test(f));
    expect(workerFile, 'worker chunk emitted').toBeTruthy();
    const w = readFileSync(join(dist, 'assets', workerFile), 'utf8');
    expect(w).not.toMatch(/["'`]\/cactus\//);
    expect(w).toMatch(/importScripts\(\s*\w+\s*\+\s*["']cactus\.js["']\s*\)/);
    expect(w).toMatch(/locateFile/);
  });

  it('main bundle resolves cactus base relative to document.baseURI and no asset is root-absolute', () => {
    const assets = readdirSync(join(dist, 'assets'));
    const mainFile = assets.find((f) => /^index-.*\.js$/.test(f));
    expect(mainFile).toBeTruthy();
    const m = readFileSync(join(dist, 'assets', mainFile), 'utf8');
    expect(m).toMatch(/new URL\(\s*["']cactus\/["']\s*,\s*document\.baseURI\s*\)/);
    expect(m).not.toMatch(/["'`]\/(?:cactus|models|samples|assets)\//);
  });
});

describe('pages.yml', () => {
  const yml = readFileSync(join(root, '.github', 'workflows', 'pages.yml'), 'utf8');
  const top = (key) => {
    // body of a top-level key: lines after `key:` until the next non-indented line
    const m = yml.match(new RegExp(`^${key}:[^\\n]*\\n((?:[ \\t]+[^\\n]*\\n?|\\s*\\n)*)`, 'm'));
    return m ? m[1] : '';
  };

  it('triggers on push to main and workflow_dispatch', () => {
    const on = top('on');
    expect(on).toMatch(/^\s+push:/m);
    expect(on).toMatch(/branches:\s*\[\s*["']?main["']?\s*\]|branches:\s*\n\s+-\s*["']?main["']?/);
    expect(on).toMatch(/^\s+workflow_dispatch:/m);
  });

  it('permissions include pages: write and id-token: write', () => {
    const p = top('permissions');
    expect(p).toMatch(/^\s+pages:\s*write\s*$/m);
    expect(p).toMatch(/^\s+id-token:\s*write\s*$/m);
  });

  it('builds and uploads dist, then deploys', () => {
    expect(yml).toMatch(/run:\s*npm ci/);
    expect(yml).toMatch(/run:\s*npm run build/);
    expect(yml).toMatch(/uses:\s*actions\/upload-pages-artifact@v\d+\s*\n\s+with:\s*\n\s+path:\s*\.?\/?dist\s*$/m);
    expect(yml).toMatch(/uses:\s*actions\/deploy-pages@v\d+/);
    expect(yml.indexOf('npm run build')).toBeLessThan(yml.indexOf('upload-pages-artifact'));
  });
});
