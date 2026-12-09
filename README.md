# Sprite Model

Runs the Mirage vision model (detection, scene description, yes/no questions) entirely in your browser,
on desktop and mobile, through the Cactus WebAssembly runtime. Nothing is uploaded. Two models are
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

Mirage model and Cactus runtime (c) Cactus Compute, Apache-2.0: https://huggingface.co/Cactus-Compute/mirage.
See NOTICE. Licensed under Apache-2.0.
