# How an aeroplane stays in the air

An interactive 3D explainer of the four forces of flight, drawn as a white
engineering drawing sheet with Three.js. A twin-engine airliner takes off,
climbs, cruises, descends, stalls and recovers. One flight simulation drives
every part, so the controls, forces, airflow, instruments and graphs always
agree.

It is an AI model test. The code in `dist/aeroplane/` and in this folder was
written by Ling-3.3-flash from written briefs, one module at a time, then
corrected by the same model from measurements and descriptions of screenshots.

Edited by hand: four import lines, the stall angle's constant in
`src/physics.js`, one limit in `src/flight.js`, the wake's width in
`src/airfoil.js`, a duplicated block in `index.html`, and the copies of Three.js
r186 in `vendor/` and of the fonts in `fonts/`. The gains of the autopilot were
found by hand in a small prototype and given to the model as formulas.

## Use it

The page is `/aeroplane`. Locally it uses ES modules, so it needs a web server
rather than a double-click: `npm run dev`, then open `/aeroplane/`. It is linked
from the AI Model Tests section of the portfolio.

| Control | What it does |
| --- | --- |
| Drag the aeroplane | turn it; double-click for the first view again |
| Ctrl + wheel, or pinch | zoom |
| Flight phases, or keys 1 to 6 | jump to takeoff, climb, cruise, descent, stall or recovery |
| Throttle, elevator, flaps, weight, bank, gear, spoilers | fly by hand; "Return to plan" gives the flight back to the autopilot |
| Flight timeline | drag to any moment; arrow keys move one second |
| Drag the wing in the cross-section | set its angle of attack |
| Point at the air in the cross-section | read its speed and pressure |
| Airflow, Pressure, Force vectors, Labels, Wing cross-section, Orbit | show or hide; keys A, P, F, L, W, O |
| 1/10, 1/4, 1× | slow motion, also with `[` and `]` |
| Space | play or pause |

A control moved by hand takes over only its own job. With the throttle at 100 %
the autopilot still holds the height, so the aeroplane speeds up instead of
climbing.

With reduced motion switched on in the system, the page starts paused. If the
frame rate drops, the resolution steps down. The page needs WebGL 2.

## What is real and what is simplified

- Lift is ½ρV²S·CL and drag is ½ρV²S·CD, with a wing area of 122.6 m² and a span
  of 34.1 m, typical of a 150-seat airliner. Drag is the sum of the clean
  aeroplane, gear, flaps, spoilers, lift-induced drag and separated flow. The
  ground weakens the induced drag near the runway.
- Air density, pressure and temperature follow the International Standard
  Atmosphere.
- The aeroplane has mass and pitch inertia. Its speed, path and pitch come from
  the forces and moments, not from a recorded animation. Roll and yaw are simpler.
- Angle of attack is pitch minus flight path. The 3D view, the angle diagram and
  the readings show it apart from pitch.
- In the stall the flow separates from the trailing edge forwards (Kirchhoff's
  model) with a short delay. The critical angle is 14.3° with flaps up. Lift
  falls, drag rises and the recovery has to lower the angle first. The flight
  plan loses about 800 m.
- The critical angle does not change with Mach number. On a real airliner at
  11,000 m it is several degrees lower.
- The cross-section is the exact flow of an ideal fluid round a smooth wing
  shape, with the Kutta condition. The rows of dots start together, and the upper
  ones reach the trailing edge first: the air above does not have to "catch up".
- Separated air, eddies, the boundary layer and the tip vortices are
  illustrations fitted to the simulated lift. This is not computational fluid
  dynamics.
- To be visible, the air moves about seven times slower than in life, the
  downwash is drawn 1.8 times stronger, and the thrust and drag arrows are twice
  as long as lift and weight for the same force. The numbers are never scaled.
- Zigzags on the timeline mark the cuts between the parts of the flight.

## Record the walkthrough

The recorder steps the page one frame at a time and moves a drawn cursor with
real mouse events, so the film is exact however slow the computer is. It needs
Playwright with Chromium, and ffmpeg.

```sh
node scripts/aeroplane/record.mjs
```

It writes `aeroplane-walkthrough.mp4` (45 seconds, 1920×1080, 60 frames a second,
with sound), the sound as WAV and a JSON file with the flight data of every frame.

- `--still 12.5,30` writes pictures of those seconds instead of a film.
- `--from 20 --to 25` records only that part. `--workers 3` sets how many
  browsers draw at once. An interrupted recording carries on where it stopped.
- `--sound-only` makes the sound again without drawing.
- Without a graphics card, put `SOFTWARE_GL=1` in front.

The turbofans are made in code from the recorded fan speed: the whine follows the
speed at which the blades pass, and the roar follows the thrust. Wind follows the
airspeed, and the stall adds a low buffet. The script prints the pitch it expected
beside the pitch it measured.

## How it is put together

There are no models, pictures or sound recordings: everything is made in code.

| File | What it holds |
| --- | --- |
| `src/physics.js` | atmosphere, lift, drag, thrust, stall and the equations of motion |
| `src/flight.js` | the autopilot, the flight plan, taking over by hand, time |
| `src/airfoil.js` | the flow round the wing section |
| `src/plan.js`, `src/geom.js` | the wing's outline; shared shape builders |
| `src/fuselage.js`, `src/wing.js`, `src/tail.js`, `src/engines.js`, `src/gear.js` | the aircraft and its moving parts |
| `src/world.js` | runway, ground, clouds and shadow |
| `src/airflow.js`, `src/pressure.js`, `src/forces.js` | streamlines, particles and vortices; surface pressure; arrows and angles |
| `src/materials.js`, `src/ink.js` | toon shading and ink outlines |
| `src/stage.js`, `src/labels.js` | camera, dragging, balloons and tags |
| `src/section.js` | the enlarged cross-section |
| `src/instruments.js`, `src/charts.js`, `src/panels.js` | airspeed, horizon and altitude; graphs and timeline; phase text and readings |
| `src/main.js` | the clock, the controls and the keyboard |
| `walkthrough.mjs`, `record.mjs`, `sound.mjs` (this folder) | the film's choreography, the recorder, the sound |
