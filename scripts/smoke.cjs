// Node smoke test: node scripts/smoke.cjs <rgbfile> <w> <h>
// Loads public/cactus + both models, runs detection and a yes/no question.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', 'public');
const [rgbFile, W, H] = [process.argv[2], +process.argv[3], +process.argv[4]];
// package.json is type=module, so cactus.js (CommonJS-style script) is evaluated by hand
const mod = { exports: {} };
new Function('module', 'exports', 'require', '__dirname', '__filename', fs.readFileSync(path.join(root, 'cactus', 'cactus.js'), 'utf8'))(mod, mod.exports, require, path.join(root, 'cactus'), path.join(root, 'cactus', 'cactus.js'));
const create = mod.exports;
const Q = 'Is there a person in the image?';

(async () => {
  const M = await create({ locateFile: (f) => path.join(root, 'cactus', f) });
  const rgb = fs.readFileSync(rgbFile);
  if (rgb.length !== W * H * 3) throw new Error('rgb size mismatch');
  for (const name of ['original', 'best']) {
    const cact = fs.readFileSync(path.join(root, 'models', name + '.cact'));
    const p = M._malloc(cact.length);
    M.HEAPU8.set(cact, p);
    const rc = M.ccall('cactus_load', 'number', ['number', 'bigint'], [p, BigInt(cact.length)]);
    M._free(p);
    if (rc < 0 || !(M.ccall('cactus_models', 'number', [], []) & 4)) throw new Error(name + ': load failed ' + M.ccall('cactus_last_error', 'string', [], []));
    const ip = M._malloc(rgb.length);
    M.HEAPU8.set(rgb, ip);
    const cap = 1 << 20, op = M._malloc(cap);
    for (const opts of [{ conf: 0.3 }, { form: { [Q]: { enum: ['yes', 'no'] } } }]) {
      const t = Date.now();
      const r = M.ccall('cactus_describe', 'number',
        ['number', 'number', 'number', 'string', 'string', 'string', 'number', 'number'],
        [ip, W, H, JSON.stringify(opts), null, null, op, cap]);
      if (r < 0) throw new Error(name + ': ' + M.ccall('cactus_last_error', 'string', [], []));
      const j = JSON.parse(M.UTF8ToString(op));
      const show = opts.form ? JSON.stringify(j.form) : j.objects.map((o) => `${o.name}:${o.score.toFixed(2)}`).join(', ');
      console.log(name, opts.form ? 'yesno' : 'detect', Date.now() - t, 'ms', show.slice(0, 300));
    }
    M._free(ip); M._free(op);
  }
  console.log('SMOKE OK');
})().catch((e) => { console.error('SMOKE FAIL', e); process.exit(1); });
