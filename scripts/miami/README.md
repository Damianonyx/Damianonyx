# Miami Velocity

A 3D arcade street race drawn live with Three.js and WebGL: three laps against
four rivals round a beach city, plus a 45-second demo that drives itself.

It is an AI model test. The code in `dist/miami/` was written by Ling-3.3-flash
from written briefs, one module at a time, then corrected by the same model from
test results and descriptions of screenshots.

Edited by hand: one export line in `track.js`, one shader guard in
`materials.js`, the script in `index.html` that lets the page work without a
trailing slash, and the copies of Three.js r186 in `vendor/`.

## Play it

The page is `/miami`. Locally it uses ES modules, so it needs a web server
rather than a double-click: `npm run dev`, then open `/miami/`. It is linked from
the AI Model Tests section of the portfolio.

| Key | Action |
| --- | --- |
| W A S D or arrows | drive |
| Space | drift |
| Shift | nitro |
| C, R, P or Esc | camera, restart, pause |
| F, M | fullscreen, mute |

On a phone, hold the pads to steer; the throttle is automatic. The race can be
replayed from the results screen.

The picture is 16:9 and at most 1920×1080. A graphics card is expected. If the
frame rate drops, the resolution steps down first, then the shadows and effects.

## The demo

`demo.js` fixes every car's path in advance, so the demo is the same each time.

| Seconds | What happens |
| --- | --- |
| 0–4 | countdown on the grid, in fifth place |
| 4–14 | launch, nitro, two overtakes and a near miss with the roadworks |
| 14–24 | drifts through the bay corners, then third to second |
| 24–42 | chasing the leader through the shopping streets |
| 42–45 | the last overtake, out of the final corner and over the line |

## How it is put together

There are no models, photographs or recordings: every shape, texture and sound
is made in code.

| File | What it holds |
| --- | --- |
| `track.js` | the 2.3 km circuit, racing line, checkpoints and roadworks |
| `physics.js`, `ai.js`, `race.js` | handling and collisions, rival drivers, laps and rules, at 120 steps a second |
| `demo.js` | the demo choreography |
| `carbody.js`, `carmodel.js`, `wheels.js` | the cars |
| `road.js`, `hotels.js`, `shops.js`, `buildings.js`, `lots.js`, `signs.js` | road and city |
| `ocean.js`, `beach.js`, `palms.js`, `people.js`, `props.js`, `sky.js` | sea, beach, palms, pedestrians, street furniture, sun and sky |
| `textures.js`, `materials.js`, `geo.js` | drawn textures, shaders, batching |
| `camera.js`, `fx.js`, `post.js` | chase camera; smoke, skid marks and flames; motion blur, bloom and tone |
| `audio.js`, `hud.js`, `input.js` | sound, instruments, keyboard, gamepad and touch |
| `main.js` | loading, modes, replay, quality steps |
