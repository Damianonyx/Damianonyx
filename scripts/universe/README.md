# Time and the universe

A 45-second film drawn live with Three.js and WebGL, in a seamless loop: a gold
pocket watch unfolds around an eye, the camera falls through the pupil into a
tunnel of gears, comes out at Saturn, and the planet turns back into the watch.

## Watch it

Live at <https://damianonyx.dev/universe>. Locally it uses ES modules, so it
needs a web server rather than a double-click: `npm run dev`, then open
`/universe/`.

It starts by itself, 1920×1080 inside a 16:9 frame. Browsers hold sound back
until the page is touched, so the ticking comes in with the first click or key,
already in step with the picture.

A graphics card is expected. If 60 fps does not hold, the resolution steps down
until it does.

## Make a video

```sh
node scripts/universe/render.mjs film.mp4                       # 1080p, 60 fps
node scripts/universe/render.mjs small.mp4 --width 1280 --fps 30
```

Needs `playwright` and `ffmpeg`. Every frame is drawn from its own timestamp, so
a slow machine takes longer but gives the same film. Set `SOFTWARE_GL=1` where
there is no GPU.

## How it is put together

The film is in `dist/universe/`; this folder holds the tools that make its sound
and video. Every frame depends only on the loop time, which is why the end meets
the start.

| File | What it holds |
| --- | --- |
| `src/timeline.js` | the cue sheet that picture and sound both read |
| `src/camera.js` | the one continuous camera move |
| `src/watch.js`, `eye.js`, `wings.js`, `tunnel.js`, `space.js`, `sky.js` | the things in the film |
| `src/materials.js`, `textures.js`, `env.js`, `geometry.js` | metal, enamel, sapphire, light and gear shapes, all generated in code |
| `src/post.js` | depth of field, bloom, occlusion, grain and grade |
| `src/film.js` | puts it together and draws any moment |
| `src/main.js` | the player: clock, sound sync, quality steps |
| `scripts/universe/score.js` | the soundtrack, synthesised from the cue sheet |

After moving a cue in `timeline.js`, rebuild the sound with
`node scripts/universe/score.mjs`.

Three.js 0.180 is included in `dist/universe/vendor/` under its MIT licence.
