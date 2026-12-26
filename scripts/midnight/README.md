# Midnight rain

A 45-second film of a Japanese cyberpunk street at midnight, drawn live with
Three.js and WebGL in one unbroken take.

| Seconds | What happens |
| --- | --- |
| 0–10 | on foot down a deserted alley in the rain: neon, advertisements, paper lanterns |
| 10–20 | up to a ramen shop: stools, steaming pots, red curtains, handwritten menus, vending machines |
| 20–30 | onto a wooden bridge, then over its rail to the koi in the canal, neon and raindrops on the water |
| 30–40 | along the canal, past bicycles, old storefronts, cables, street lamps and the towers |
| 40–45 | back and up, until the whole district lies mirrored in the canal |

The film and its soundtrack script were written by Ling-3.3-Flash. Claude
directed: wrote the briefs and the tools around them,
rendered the frames, and sent back what was wrong until it was right.

## Watch it

The page is `/midnight`. Locally it uses ES modules, so it needs a web server
rather than a double-click: `npm run dev`, then open `/midnight/`.

It starts by itself, 1920×1080 inside a 16:9 frame, with nothing on screen but
the film, and starts over when it ends. Browsers hold sound back until the page
is touched, so the sound comes in with the first click or key, already in step
with the picture.

A graphics card is expected. If 60 fps does not hold, the resolution steps down
until it does. Without WebGL 2 the page shows a still.

## Make a video

```sh
node scripts/midnight/render.mjs midnight.mp4                    # 1080p, 60 fps
node scripts/midnight/render.mjs small.mp4 --width 1280 --fps 30
```

Needs `playwright` and `ffmpeg`. Every frame is drawn from its own timestamp, so
a slow machine takes longer but gives the same film. An interrupted render picks
up where it stopped. Set `SOFTWARE_GL=1` where there is no GPU.

## How it is put together

The film is in `dist/midnight/`; this folder holds the tools that make its
sound, fonts and video. There are no models, photographs or recordings: every
shape, texture, sign and sound is made in code.

| File | What it holds |
| --- | --- |
| `src/camera.js` | the one continuous camera move, footsteps, focus and fades |
| `src/street.js`, `ramen.js`, `banks.js`, `props.js` | the alley, the ramen shop and vending machines, both banks of the canal, bicycles, lamps, willows and cables |
| `src/canal.js`, `skyline.js` | the bridge, quay walls and canal bed; the towers and the hologram koi |
| `src/parts.js`, `util.js` | shopfronts, eaves, curtains, lanterns and signs; the geometry kit they are built with |
| `src/atlas.js`, `paint-*.js` | every sign, menu, poster and screen, painted on one canvas |
| `src/surfaces.js`, `material.js` | plaster, wood, tile, brick and paving; how they look when wet |
| `src/lights.js` | light from every sign and lamp, baked into a volume when the page loads |
| `src/water.js`, `koi.js` | mirrors, ripples and the view under the surface; the fish |
| `src/rain.js`, `steam.js` | rain, splashes, steam and mist |
| `src/post.js` | occlusion, volumetric fog, depth of field, bloom and grade |
| `src/film.js`, `main.js` | puts it together and draws any moment; the player |

After changing a sign, run `fonts.py` so that its characters are in the fonts.
After changing the timing, rebuild the sound:

```sh
node scripts/midnight/sound.mjs rain.wav
ffmpeg -i rain.wav -c:a libmp3lame -b:a 192k dist/midnight/assets/rain.mp3
```

Three.js 0.180 is shared with the other films, in `dist/universe/vendor/`, under
its MIT licence. The sign fonts are under the SIL Open Font License; see
`dist/midnight/assets/fonts/OFL.txt`.
