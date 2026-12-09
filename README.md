# Sprite Model

Sprite Model is a tiny (22 MB) vision model (objects, scene description, yes/no questions) that runs entirely
in your browser tab, live from your camera or on an uploaded image, on desktop and mobile through WebAssembly. Nothing is uploaded. Two models are
compared side by side: **Original**, and **Best** (a paper-style weight edit that is better at yes/no
questions; Original is better at detection).

Live: https://vjk7989.github.io/sprite-model/

## Run locally

```
npm i && npm run dev
```

`npm run build` writes the static site to `dist/`; `npm test` runs unit tests;
`node scripts/smoke.cjs <rgbfile> <w> <h>` exercises the runtime and both models in Node.

First load downloads about 43 MB of models (cached afterwards in the browser Cache API).
Images are downscaled to at most 640 px on the longest side before inference.

## Credits

Built on the open Apache-2.0 Mirage model and runtime by Cactus Compute. See NOTICE. Licensed under Apache-2.0.
