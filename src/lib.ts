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
