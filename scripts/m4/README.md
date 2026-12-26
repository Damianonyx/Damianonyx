# The engineering behind a BMW M4

An interactive 3D explainer of an M4 Competition of the G82 type, drawn as a
white engineering drawing sheet with Three.js. The car is built from 52 numbered
components that come apart along their own assembly axes, and one simulation
drives everything that moves.

It is an AI model test. The code in `dist/m4/` and in this folder was written by
Ling-3.3-flash from written briefs, one module at a time, then corrected by the
same model from measurements, collision tests and screenshots.

Edited by hand: one stray line removed from `style.css`, the copies of Three.js
r186 in `vendor/` and of the fonts in `fonts/`, and this file.

This is an independent study and is not affiliated with BMW AG.

## Use it

The page is `/m4`. Locally it uses ES modules, so it needs a web server rather
than a double-click: `npm run dev`, then open `/m4/`.

| Control | What it does |
| --- | --- |
| Drag, wheel or pinch | turn and zoom |
| Click a part or its balloon | name, facts and a closer look |
| Chassis to Bodywork | isolates that system and shows how it works |
| Timeline | drag to take the car apart and build it again, or press one of its stages |
| Reverse, Play, Pause, Reset | run the assembly by itself |
| Explosion distance | opens the assembled car all at once, outer parts first |
| Engine speed, gear, steering, suspension, braking | drive the simulation |
| Bodywork, X-Ray, Power flow, Airflow, Heat, Labels, Orbit | what is shown |
| Sound | engine, turbochargers and assembly sounds |
| Watch the film | the 45-second walkthrough, live |
| Space, R, L, X, B, Escape | play or pause, reset, labels, X-ray, bodywork, close |

If the frame rate drops, the resolution steps down. The page needs WebGL 2.

## What is real and what is simplified

From BMW's press material and specification databases:

- 4,794 mm long, 1,887 mm wide, 2,857 mm wheelbase, track 1,617 and 1,605 mm,
  tyres 275/35 R19 and 285/30 R20, drag coefficient 0.34, 1,725 kg.
- 2,993 cm³ with 84 mm bore and 90 mm stroke, compression 9.3:1, 375 kW (510 PS)
  and 650 Nm.
- Gear ratios 5.000, 3.200, 2.143, 1.720, 1.313, 1.000, 0.823 and 0.640, reverse
  3.478, final drive 3.154, overall steering ratio 15.0.
- Discs of 380 mm with six-piston fixed calipers in front, 370 mm with
  single-piston floating calipers behind.

Estimates and models:

- The shapes are modelled by eye after the G82 and are not BMW's data.
- Rod length, centre-of-gravity height, frontal area, spring rates, tooth counts
  and the shape of the torque curve between the published points are assumptions.
  The firing order 1-5-3-6-2-4 is the usual one for an inline-six.
- The four planetary gearsets are solved for every gear from which three of the
  five shift elements are closed, so each sun, ring and carrier turns at its own
  correct speed and the output matches the published ratios.
- Weight transfer, pitch, dive and roll follow from the acceleration, the
  wheelbase, the track and an assumed centre of gravity. Brake temperature
  comes from the braking energy, the disc mass and simple cooling.
- Rotating parts are shown at 1/40 of their real speed. The readings and the
  sound use the real speed.
- The airflow lines bend around the measured body shape and speed up where it
  narrows the path. They are not a flow simulation.
- The colours of heat and power flow follow the simulated temperature and
  torque. The scale is an illustration.

## Movement without collisions

Each component has one or two straight moves and a time window inside its
assembly stage, all in `src/catalog.js`. The paths were checked by sampling the
meshes in small cells at up to 160 positions of the timeline and comparing every
pair of parts with its fitted state. On the timeline nothing passes through
anything else; what remains are contacts of a few cells where parts mate. The
explosion slider opens many parts at once and has slightly larger touches of the
same kind.

## Record the walkthrough

The recorder steps the page one frame at a time, so the film is exact however
slow the computer is. It needs Playwright with Chromium, and ffmpeg.

```sh
node scripts/m4/record.mjs m4-walkthrough-silent.mp4
node scripts/m4/sound.mjs m4-walkthrough-silent.json
```

The first command writes a silent 1920×1080 film at 60 frames a second and a
JSON file with the engine state and every mounting sound of each frame. The
second makes the sound from that file and writes `m4-walkthrough.mp4`.

- `--still 12.5,30` writes pictures of those seconds instead of a film.
- `--from 20 --to 25` records only that part. `--workers 3` sets how many
  browsers draw at once. An interrupted recording carries on where it stopped;
  use `--fresh` after changing the code.
- Without a graphics card, put `SOFTWARE_GL=1` in front.

The sound is synthesised sample by sample in `src/synth.js`, for the page and
the film alike: one pulse for every firing, sent through resonating pipes for the
exhaust, with whistle and hiss for the turbochargers and struck-metal tones for
clicks, clunks and latches.

## How it is put together

There are no models, pictures or sound recordings: everything is made in code.

| File | What it holds |
| --- | --- |
| `src/catalog.js` | the 52 components: names, facts, stages, movement paths; the eight sections |
| `src/sim.js` | engine, gearsets, driveline, vehicle motion, brakes, temperatures |
| `src/assembly.js` | positions, views and picking of all components |
| `src/bodyshape.js`, `src/outlines.js`, `src/skin.js`, `src/panelmesh.js` | the body surface, the panel joints, and panels cut from it |
| `src/body-front.js`, `src/body-side.js`, `src/body-rear.js` | body panels, doors, lights, glass, grille |
| `src/chassis.js`, `src/subframes.js`, `src/suspension.js`, `src/steering.js`, `src/brakes.js`, `src/wheels.js` | floor, axles, steering and cooling, brakes, wheels |
| `src/engine-core.js`, `src/engine-top.js`, `src/induction.js` | block, crank and pistons; head, valves and belt drive; turbochargers, intake and exhaust |
| `src/gearbox.js`, `src/geartrain.js`, `src/driveline.js` | converter and casing, planetary gears, shafts and differential |
| `src/interior.js` | seats, dashboard, console, steering wheel |
| `src/airflow.js`, `src/powerflow.js`, `src/marks.js` | streamlines, torque flow, axes and load arrows |
| `src/materials.js`, `src/geo.js`, `src/elements.js` | materials, studio light and effect shader; geometry helpers; gears, bolts and springs |
| `src/stage.js`, `src/labels.js`, `src/ui.js` | camera and light, balloons and dimensions, panels and controls |
| `src/demos.js`, `src/film.js` | what each section demonstrates; the film's choreography |
| `src/synth.js`, `src/synth-worklet.js`, `src/audio.js` | sound |
| `src/main.js` | puts it together: state, frame loop, actions |
| `record.mjs`, `sound.mjs` (this folder) | the recorder and the film's sound |
