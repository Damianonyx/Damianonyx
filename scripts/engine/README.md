# How a car engine turns fuel into motion

An interactive 3D explainer of an inline-four, four-stroke petrol engine, drawn
as a white engineering drawing sheet with Three.js. One crank angle drives
every part, so the pistons, valves, spark, gas, pressure and chart always agree.

It is an AI model test. The code in `dist/engine/` and in this folder was
written by Ling-3.3-flash from written briefs, one module at a time, then
corrected by the same model from measurements and descriptions of screenshots.

Edited by hand: one import line in `src/bottom.js`, the page's `<title>`, one
encoder setting in `record.mjs`, and the copies of Three.js r186 in `vendor/`
and of the fonts in `fonts/`.

## Use it

The page is `/engine`. Locally it uses ES modules, so it needs a web server
rather than a double-click: `npm run dev`, then open `/engine/`. It is linked from
the AI Model Tests section of the portfolio.

| Control | What it does |
| --- | --- |
| Drag the engine | turn it; double-click for the first view again |
| Ctrl + wheel, or pinch | zoom |
| Stroke list, Back and Next | glide to a stroke of the followed cylinder |
| Accelerator | sets the target speed; the engine takes a moment to follow |
| 1/200, 1/60, 1/12 | slow motion |
| Firing chart | drag to turn the crank, click a row to follow that cylinder |
| Numbers 1 to 4 on the engine | follow that cylinder |
| Casing, Gas flow, Labels, Orbit | show, hide, or let the view turn by itself |
| Space, left and right arrows | play or pause, previous and next stroke |

With reduced motion switched on in the system, the page starts paused.

If the frame rate drops, the resolution steps down. The page needs WebGL 2.

## What is real and what is simplified

- Slider-crank motion with an 86 mm bore and stroke and a 146 mm rod, firing
  order 1-3-4-2, camshafts at half crank speed, and lobes shaped so that they
  touch the valve at its exact lift.
- Pressure comes from a simple cycle model (compression, heat release over the
  burn, expansion), recalculated for the speed and load. It peaks near 20 bar
  at idle and 66 bar at full throttle.
- The spark moves earlier as the speed rises, as in a real engine.
- The gas colours, the particles and the glow of the exhaust are illustrations.
- At 1/12 speed the strokes can change 18 times a second, so the stroke panel
  and the readings then show a snapshot about three times a second.

## Record the walkthrough

The recorder steps the page one frame at a time and moves a drawn cursor with
real mouse events, so the film is exact however slow the computer is. It needs
Playwright with Chromium, and ffmpeg.

```sh
node scripts/engine/record.mjs engine-walkthrough-silent.mp4
node scripts/engine/sound.mjs engine-walkthrough-silent.json
```

The first command writes a silent 1920×1080 film at 60 frames a second and a
JSON file with the speed, throttle and load of every frame. The second makes the
engine sound from that file and writes `engine-walkthrough.mp4`.

- `--still 12.5,30` writes pictures of those seconds instead of a film.
- `--from 20 --to 25` records only that part. `--workers 3` sets how many
  browsers draw at once. An interrupted recording carries on where it stopped.
- Without a graphics card, put `SOFTWARE_GL=1` in front.

In the sound, every firing is one pulse: two for each turn of the crank, at the
real speed on the tachometer rather than the slowed-down picture. The script
prints the pitch it expected beside the pitch it measured.

## How it is put together

There are no models, pictures or sound recordings: everything is made in code.

| File | What it holds |
| --- | --- |
| `src/cycle.js` | sizes, crank motion, valve lift, strokes, pressure |
| `src/crank.js`, `src/bottom.js`, `src/top.js` | crankshaft and flywheel; rods, pistons and block; head, valves, springs, cams and plugs |
| `src/belt.js`, `src/manifolds.js`, `src/casing.js` | timing belt, intake and exhaust, dashed casing |
| `src/gas.js` | gas in the cylinders, particles, spark |
| `src/materials.js`, `src/ink.js` | toon shading and ink outlines |
| `src/stage.js`, `src/labels.js` | camera, dragging, balloons and leader lines |
| `src/panels.js`, `src/tach.js`, `src/pv.js`, `src/chart.js` | readings, tachometer, pressure-volume loop, firing chart |
| `src/main.js` | the clock, engine speed, heat and controls |
| `walkthrough.mjs`, `record.mjs`, `sound.mjs` (this folder) | the film's choreography, the recorder, the sound |
