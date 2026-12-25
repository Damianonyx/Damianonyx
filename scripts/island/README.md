# The island

A 45-second film drawn live with Three.js and WebGL, in one unbroken take.

| Seconds | What happens |
| --- | --- |
| 0–10 | over a turquoise sea, past an old wooden sailing ship, to a palm beach |
| 10–20 | on foot along a wooden path, through flowers and butterflies, to a waterfall and its lagoon |
| 20–30 | clouds gather, then rain, wind, lightning and waves breaking on the cliffs |
| 30–40 | the storm clears into night; a treehouse lit by lanterns, with fireflies around it |
| 40–45 | up and away, until the whole island lies under the moon and stars |

## Watch it

The page is `/island`. Locally it uses ES modules, so it needs a web server
rather than a double-click: `npm run dev`, then open `/island/`.

It starts by itself, 1920×1080 inside a 16:9 frame, with nothing on screen but
the film, and starts over when it ends. Browsers hold sound back until the page
is touched, so the sound comes in with the first click or key, already in step
with the picture.

A graphics card is expected. If 60 fps does not hold, the resolution steps down
until it does.

## Make a video

```sh
node scripts/island/render.mjs island.mp4                       # 1080p, 60 fps
node scripts/island/render.mjs small.mp4 --width 1280 --fps 30
```

Needs `playwright` and `ffmpeg`. Every frame is drawn from its own timestamp, so
a slow machine takes longer but gives the same film. An interrupted render picks
up where it stopped. Set `SOFTWARE_GL=1` where there is no GPU.

## How it is put together

The film is in `dist/island/`; this folder holds the tools that make its sound
and video. There are no models, photographs or recordings: every shape, texture
and sound is made in code.

| File | What it holds |
| --- | --- |
| `src/timeline.js` | the cue sheet that picture and sound both read: weather, lightning, waves, ship |
| `src/layout.js` | where everything on the island is |
| `src/camera.js` | the one continuous camera move |
| `src/ocean.js` | waves summed from a wind spectrum with deep-water dispersion, breakers that follow the shore, refraction, reflection and foam |
| `src/terrain.js`, `foliage.js`, `scatter.js` | the land, the plants, and where each one grows |
| `src/ship.js`, `house.js`, `falls.js`, `wood.js` | the ship, the treehouse, the waterfall, planks and cloth |
| `src/fx.js`, `life.js` | rain, lightning and spray; butterflies, gulls and fireflies |
| `src/sky.js`, `light.js`, `shared.js`, `shadows.js` | clouds, stars and moon; time of day; the lighting model; shadows |
| `src/post.js` | occlusion, light shafts, depth of field, motion blur, bloom and grade |
| `src/film.js` | puts it together and draws any moment |
| `src/main.js` | the player: clock, sound sync, quality steps |
| `scripts/island/score.mjs` | the soundtrack, heard from wherever the camera is |

After moving a cue in `timeline.js` or `camera.js`, rebuild the sound with
`node scripts/island/score.mjs` (Node 22.15 or later). `LEVELS=1` prints how loud
each layer is over time.

Three.js 0.180 is shared with the other film, in `dist/universe/vendor/`, under
its MIT licence.
