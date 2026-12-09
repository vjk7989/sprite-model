export type Box = [number, number, number, number];
export interface Obj { name: string; bbox: Box; score: number; position: string; description: string }
export interface Described { scene: Record<string, unknown>; objects: Obj[] }
export interface Answer { value: 'yes' | 'no' | null; p_yes: number; p_no: number }

/** RGBA -> RGB (drops alpha). */
export function toRGB(rgba: Uint8ClampedArray): Uint8Array {
  const n = Math.floor(rgba.length / 4);
  const out = new Uint8Array(n * 3);
  for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) {
    out[k] = rgba[j];
    out[k + 1] = rgba[j + 1];
    out[k + 2] = rgba[j + 2];
  }
  return out;
}

/** Scale so the longest side is <= max (never upscales). */
export function fitSize(w: number, h: number, max = 640): { w: number; h: number } {
  const m = Math.max(w, h);
  if (m <= max) return { w, h };
  const s = max / m;
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** bbox [x1,y1,x2,y2] on a 0-1000 grid -> [x,y,w,h] in pixels. */
export function scaleBox(bbox: number[], w: number, h: number): Box {
  const [x1, y1, x2, y2] = bbox;
  return [(x1 * w) / 1000, (y1 * h) / 1000, ((x2 - x1) * w) / 1000, ((y2 - y1) * h) / 1000];
}

export function parseDescribe(json: any): Described {
  const objs = Array.isArray(json?.objects) ? json.objects : [];
  return {
    scene: json?.scene && typeof json.scene === 'object' ? json.scene : {},
    objects: objs.map((o: any): Obj => ({
      name: String(o?.name ?? '?'),
      bbox: Array.isArray(o?.bbox) && o.bbox.length === 4 ? (o.bbox as Box) : [0, 0, 0, 0],
      score: Number(o?.score ?? 0),
      position: String(o?.position ?? ''),
      description: String(o?.description ?? ''),
    })),
  };
}

export function parseAnswer(json: any, q: string): Answer | null {
  const f = json?.form?.[q];
  if (!f) return null;
  const v = f.value === 'yes' || f.value === 'no' ? f.value : null;
  return { value: v, p_yes: Number(f.probabilities?.yes ?? 0), p_no: Number(f.probabilities?.no ?? 0) };
}

export function yesNoOptions(q: string): { form: Record<string, { enum: string[] }> } {
  return { form: { [q]: { enum: ['yes', 'no'] } } };
}

/** One-line summary of the scene object. */
export function sceneText(scene: Record<string, unknown>): string {
  return Object.values(scene).filter((v) => typeof v === 'string' && v).join(' · ');
}

/** Counts objects per name, keeping first-seen order. */
export function countNames(objects: { name: string }[]): [string, number][] {
  const m = new Map<string, number>();
  for (const o of objects) m.set(o.name, (m.get(o.name) ?? 0) + 1);
  return [...m];
}

const IRREGULAR: Record<string, string> = { person: 'people', man: 'men', woman: 'women', child: 'children' };

function plural(name: string, n: number): string {
  if (n === 1) return /^[aeiou]/i.test(name) && !/^(uni|eu)/i.test(name) ? `an ${name}` : `a ${name}`;
  const irr = IRREGULAR[name.toLowerCase()];
  if (irr) return `${n} ${irr}`;
  if (/(s|x|ch|sh)$/i.test(name)) return `${n} ${name}es`;
  if (/[^aeiou]y$/i.test(name)) return `${n} ${name.slice(0, -1)}ies`;
  return `${n} ${name}s`;
}

/** Human sentence: "Outdoor park, daylight. Sees: 3 trees, 2 girls, a boy." */
export function describeSentence(scene: Record<string, unknown>, objects: { name: string }[]): string {
  const parts: string[] = [];
  const st = Object.values(scene).filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim());
  if (st.length) { const t = st.join(', ').replace(/^./, (c) => c.toUpperCase()); parts.push(/[.!?]$/.test(t) ? t : `${t}.`); }
  const c = countNames(objects.filter((o) => o.name.trim() !== ''));
  if (c.length) parts.push(`Sees: ${c.map(([n, k]) => plural(n, k)).join(', ')}.`);
  return parts.join(' ') || 'Nothing recognised yet.';
}

/** Rectangle (in CSS px of the box) where a w x h video is displayed for object-fit contain|cover. */
export function containRect(vw: number, vh: number, bw: number, bh: number, fit: 'contain' | 'cover' = 'contain'):
  { x: number; y: number; w: number; h: number } {
  if (vw <= 0 || vh <= 0) return { x: 0, y: 0, w: bw, h: bh };
  const s = fit === 'contain' ? Math.min(bw / vw, bh / vh) : Math.max(bw / vw, bh / vh);
  const w = vw * s, h = vh * s;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

/** Exponential smoothing of a rate; first sample passes through. */
export function smooth(prev: number | null, next: number, alpha = 0.3): number {
  return prev === null ? next : prev + alpha * (next - prev);
}

/** Default model mode: spare weak/touch devices. */
export function defaultMode(cores: number | undefined, coarse: boolean): 'original' | 'both' {
  return coarse || (cores ?? 8) <= 4 ? 'original' : 'both';
}

/** Copy of a describe result without (large) mask data, for display. */
export function stripMasks(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(stripMasks);
  if (json && typeof json === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(json)) if (k !== 'mask' && k !== 'masks') out[k] = stripMasks(v);
    return out;
  }
  return json;
}
