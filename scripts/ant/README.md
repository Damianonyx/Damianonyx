# The Worker

One minute in the life of a worker ant, seen through its own eyes: a 3D
simulation in Three.js and WebGL, in one unbroken take.

| Seconds | What happens |
| --- | --- |
| 0–10 | through the nest: tunnels, workers with food, the nursery, diggers at the wall |
| 10–20 | bite a clump of soil loose, carry it up the shaft, set it down on the rim of the hill |
| 20–30 | out into the morning sun: over a twig and a pebble, past mushrooms and moss, under a fallen leaf |
| 30–40 | the find: a piece of bread as big as a house; antennae first, then a bite until the crumb tears off |
| 40–50 | home along the scent trail, antennae meet, a team drags a big crumb |
| 50–60 | over the rim, down the tunnels, hand the food over, turn towards the next tunnel |

No cuts, no view from outside, no text, no music, no controls.

## Watch it

The page is `/ant`. Locally it uses ES modules, so it needs a web server rather
than a double-click: `npm run dev`, then open `/ant/`. It starts by itself and
starts over when it ends. Sound comes in with the first click or key; the next
click pauses. Loading takes 15 to 20 seconds of computing.

## Make a video

```sh
node scripts/ant/sound.mjs              # the soundtrack, about 25 s
node scripts/ant/render.mjs ant.mp4     # 1920x1080, 60 fps, 3,600 frames
```

Needs `playwright` and `ffmpeg`. Set `SOFTWARE_GL=1` where there is no graphics
card. Every frame is drawn from its own timestamp, so a slow machine takes
longer but gives the same film. An interrupted render picks up where it
stopped. Four workers on a four-core processor without a graphics card took
about one second per frame.

## How it is put together

1 unit is 1 mm. There are no models, photographs or recordings: every shape,
texture and sound is made in code when the page loads.

| File in `dist/ant/src/` | What it holds |
| --- | --- |
| `layout.js` | the nest and the ground as distance fields, the way, the times of all events |
| `journey.js`, `gait.js` | our own walk: body, six feet in tripod gait, head, antennae that stop at surfaces, footfall shocks |
| `colony.js` | all other ants in one shared simulation: roles, goals, right of way, meetings, the crew at the big crumb |
| `antmodel.js`, `ants.js`, `viewer.js` | anatomy and chitin; the others in three levels of detail; our own antennae, mandibles and forelegs |
| `mesher.js`, `cave.js`, `brood.js`, `loads.js` | distance field to mesh; tunnels, roots and stones; eggs, larvae and cocoons; what ants carry |
| `ground.js`, `plants.js`, `food.js`, `fx.js` | sand, twig, needles; grass, leaves, mushrooms, moss, dew; the bread; dust, falling crumbs, the scent trail |
| `light.js`, `textures.js`, `post.js`, `kit.js` | sun, shadows, baked light in the nest, daylight that enters only through the shaft; surfaces; occlusion, sun shafts, lens, grade; geometry tools |

`scripts/ant/sound.mjs` builds the sound from the same data as the picture: our
1,071 footfalls, every step of an ant within 60 mm, the bites, antennae
drumming, falling grains, wind, leaves, crickets, grasshoppers and passing flies.

## What is simulated and what is staged

- Simulated: where every foot stands, the steps of the other ants and how they
  avoid each other, antennae touching surfaces, crumbs that fall and bounce
  under real gravity (9.81 m/s², fast at this size).
- Staged: our route, where we look, when we bite, the meeting at 43 s and the
  handover at 57 s. The simulation gives the same result every time.
- Artistic licence: a real ant sees far less sharply, a real nest is dark, and
  scent drops are not visible as amber beads. The ant is modelled on a wood ant
  (Formica), somewhat simplified.

## Who did what

The work started with Ling-3.3-Flash, which was given written briefs for every
module, as in the other projects here. For this film most of what it delivered
did not run or was wrong in substance, and was replaced by hand by Claude.

- **From Ling, with corrections:** `core.js`, `gait.js`, `layout.js` (nest plan,
  route, event times), most of `light.js`, `main.js`, the page itself, the key
  tables and antenna code in `journey.js`, body proportions and part list in
  `antmodel.js`, palettes in `textures.js`, the population list in `colony.js`.
- **Written by Claude:** `mesher.js`, `colony.js`, `post.js`, `ants.js`,
  `viewer.js`, `loads.js`, `kit.js`, `cave.js`, `brood.js`, `ground.js`,
  `plants.js`, `food.js`, `fx.js`, the rest of the files above, `sound.mjs` and
  `render.mjs`; also the tests, the direction and the review of the pictures.

## What was tested

- No other ant's body comes closer than 1.8 mm to our eye (measured in the
  browser, 40 times per second of film).
- Our eye never enters the ground. The tips of our mandibles do, by up to
  0.8 mm for moments when climbing, and on purpose while digging and depositing.
- The finished video was searched frame by frame for sudden jumps. That turned up
  daylight switching on in one frame in the shaft and the bread changing hands in
  one frame; both were repaired and those passages rendered again.
  The other parts of the video (0-12.5, 21-49.5 and 54.5-56.5 s) were drawn just
  before that repair; a comparison of 28 moments showed no visible difference there.
- The page was played through in Chromium without errors, on a processor
  without a graphics card. **Not tested:** the frame rate on a real one.
- The sound was checked by measurement (spectrum, loudness -21 LUFS, 1.5 dB less in the video, peaks),
  not by ear.

Three.js r186 is in `dist/ant/vendor/`, under the MIT licence.
