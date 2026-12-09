// T11.1 / ADR-020 visual check in real headless Edge: no horizontal scroll, 44 px touch targets on
// mobile, body text contrast >= 4.5, full-page screenshots. Screenshots go to $SHOTS_DIR
// (default: <os tmp>/sprite-shots). Plain JS: see note in build.test.js (no @types/node for tsc).
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EDGE, buildPrivate, serveDir, launchEdge, stopAll, sleep } from './helpers/browser.js';

const skipReason = EDGE ? '' : 'Microsoft Edge not found at the standard install paths';
if (skipReason) console.warn(`[visual.slow] skipped: ${skipReason}`);
const SHOTS = process.env.SHOTS_DIR || join(tmpdir(), 'sprite-shots');
const BRAND = /cactus|mirage/i;

// In-page probe: canvas-normalised colours (handles any CSS colour syntax), WCAG contrast,
// effective background = alpha-composite of ancestor backgrounds over white.
const PROBE = `(() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (top, bot) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + bot[i] * (1 - a)).concat(1); };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgOf = (el) => { const chain = []; for (let e = el; e; e = e.parentElement) chain.push(rgba(getComputedStyle(e).backgroundColor));
    return chain.reverse().reduce((acc, c) => over(c, acc), [255, 255, 255, 1]); };
  const fgOn = (el) => { const bg = bgOf(el); return { fg: over(rgba(getComputedStyle(el).color), bg), bg }; };
  const de = document.documentElement;
  const body = fgOn(document.body);
  const textEls = [...document.querySelectorAll('main p, main li, main td, main th, main h1, main h2, main h3, header p, header h1, footer p')]
    .filter((e) => e.getClientRects().length && e.textContent.trim());
  const low = textEls.map((e) => { const c = fgOn(e); return { el: e.tagName + (e.id ? '#' + e.id : '') + (e.className ? '.' + e.className : ''),
    text: e.textContent.trim().slice(0, 40), r: +ratio(c.fg, c.bg).toFixed(2) }; }).filter((x) => x.r < 4.5);
  const targets = [...document.querySelectorAll('#sandbox button, #sandbox .btn, #sandbox [role=button], #sandbox .seg span')]
    .filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect();
      return { el: e.tagName + (e.id ? '#' + e.id : '') + ' ' + e.textContent.trim().slice(0, 20), h: +r.height.toFixed(1) }; });
  const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > de.clientWidth + 1)
    .slice(0, 5).map((e) => e.tagName + (e.id ? '#' + e.id : '') + (e.className ? '.' + e.className : ''));
  const footer = document.querySelector('footer');
  const outsideText = document.body.innerText.replace(footer ? footer.innerText : '', '');
  const brandAttrs = [...document.querySelectorAll('*')].flatMap((e) => [...e.attributes]
    .filter((a) => /^(alt|title|placeholder|aria-.*)$/.test(a.name) && ${BRAND}.test(a.value)).map((a) => e.tagName + '[' + a.name + ']'));
  return { sw: de.scrollWidth, cw: de.clientWidth, bodySw: document.body.scrollWidth, wide, scrollX: (scrollTo(500, scrollY), scrollX),
    bodyRatio: +ratio(body.fg, body.bg).toFixed(2), bgLum: +lum(body.bg).toFixed(3), checked: textEls.length, low, targets,
    brandOutside: ${BRAND}.test(outsideText) || ${BRAND}.test(document.title), brandAttrs };
})()`;

const VIEWS = [
  { name: 'desktop-dark', width: 1280, height: 900, mobile: false, scheme: 'dark', shot: true },
  { name: 'desktop-light', width: 1280, height: 900, mobile: false, scheme: 'light', shot: true },
  { name: 'mobile', width: 360, height: 740, mobile: true, scheme: 'dark', shot: true },
  { name: 'mobile-light', width: 360, height: 740, mobile: true, scheme: 'light', shot: false },
  { name: 'mobile-narrow-320', width: 320, height: 640, mobile: true, scheme: 'dark', shot: false },
];

describe.skipIf(!!skipReason)('visual check in headless Edge (slow)', { timeout: 300_000 }, () => {
  let outDir, server, base, b;
  const exceptions = [];
  const results = {};

  beforeAll(async () => {
    outDir = buildPrivate('sprite-visual-dist-');
    ({ server, base } = await serveDir(outDir));
    b = await launchEdge(['--window-size=1280,900']);
    b.cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    await b.cdp.send('Runtime.enable');
    await b.cdp.send('Page.enable');
    mkdirSync(SHOTS, { recursive: true });
  }, 240_000);

  afterAll(async () => { await stopAll({ cdp: b?.cdp, edge: b?.edge, server, dirs: [b?.profile, outDir] }); });

  async function load(v) {
    await b.cdp.send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: v.mobile ? 2 : 1, mobile: v.mobile });
    await b.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v.scheme }] });
    await b.cdp.send('Page.navigate', { url: base });
    const end = Date.now() + 30_000;
    while (Date.now() < end && !(await b.ev(`document.readyState === 'complete' && document.querySelectorAll('#samples img').length === 6
      && [...document.images].every((i) => i.complete)`))) await sleep(250);
    await sleep(500);
    results[v.name] = await b.ev(PROBE);
    await b.ev('scrollTo(0, 0)');
    if (v.shot) {
      const { data } = await b.cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      writeFileSync(join(SHOTS, `${v.name}.png`), Buffer.from(data, 'base64'));
    }
    return results[v.name];
  }

  describe.each(VIEWS)('$name ($width x $height, $scheme)', (v) => {
    it('loads, renders no brand outside the footer, and has no horizontal scroll', async () => {
      const r = await load(v);
      expect(r.brandOutside, 'brand in rendered text/title outside footer').toBe(false);
      expect(r.brandAttrs).toEqual([]);
      expect(r.sw, `overflowing: ${r.wide.join(', ')}`).toBeLessThanOrEqual(v.width);
      expect(r.bodySw, 'body scrollWidth').toBeLessThanOrEqual(r.cw);
      expect(r.scrollX, 'page scrolls sideways when asked to').toBe(0);
    });

    it('body text contrast >= 4.5 and every visible text block >= 4.5', () => {
      const r = results[v.name];
      expect(r, 'load step ran').toBeTruthy();
      expect(r.bodyRatio).toBeGreaterThanOrEqual(4.5);
      expect(r.checked).toBeGreaterThan(10);
      expect(r.low, JSON.stringify(r.low)).toEqual([]);
    });

    it('colour scheme actually applied (dark bg vs light bg)', () => {
      const r = results[v.name];
      if (v.scheme === 'dark') expect(r.bgLum).toBeLessThan(0.05); else expect(r.bgLum).toBeGreaterThan(0.8);
    });

    it.runIf(v.mobile)('every visible sandbox button / control is >= 44 px tall', () => {
      const r = results[v.name];
      expect(r.targets.length).toBeGreaterThanOrEqual(5); // cam, upload, 3 mode segments
      const small = r.targets.filter((t) => t.h < 44);
      expect(small, JSON.stringify(small)).toEqual([]);
    });

    it.runIf(v.shot)('full-page screenshot saved and taller than the viewport', () => {
      const p = join(SHOTS, `${v.name}.png`);
      const st = statSync(p);
      expect(st.size).toBeGreaterThan(10_000);
      const buf = readFileSync(p); // PNG IHDR: width @16, height @20
      expect(buf.readUInt32BE(20) / (v.mobile ? 2 : 1)).toBeGreaterThan(v.height);
    });
  });

  it('no uncaught exceptions across all viewports', () => { expect(exceptions).toEqual([]); });
});

