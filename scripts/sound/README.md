# The art of sound

A 45-second motion graphics film at 120 bpm: retro-futuristic print design,
kinetic lettering, illustration and 3D chrome, drawn in the browser with
Three.js, Canvas, SVG paths and GSAP, with its own soundtrack.

| Seconds | What happens |
| --- | --- |
| 0–5 | an illustrated record spins among soundwaves, tiny stars and rings of pattern |
| 5–10 | the record drops in as the O of a giant SOUND; every letter stretches, bounces and leaves a colour trail |
| 10–16 | through the record into a city at night: the label becomes a purple moon over lit windows, clouds and water |
| 16–22 | the skyline turns into a dancing waveform, which gathers into bundles and becomes seven instruments |
| 22–28 | the guitar spins into 3D; its strings swell into ribbons of liquid chrome |
| 28–34 | the ribbons twist into a rope, then a pair of chrome headphones with spheres in orbit |
| 34–40 | the headphones collapse and burst into RHYTHM, six 3D letters each dancing on their own |
| 40–45 | everything contracts into a small record, over DAMIANONYX and MOTION DESIGN |

One object always carries over from scene to scene (record to O, label to moon,
skyline to bars, bars to instruments, drawn guitar to 3D guitar, strings to
ribbons, ribbons to headphones), so there are no cross-fades between scenes.

The film and its soundtrack script were written by Ling-3.3-Flash. Claude
directed: wrote the briefs and the tools around them, rendered the frames, sent
back what was wrong until it was right, and made the last corrections by hand.
Those are listed at the end.

## Watch it

The page is `/sound`. Locally it uses ES modules, so it needs a web server
rather than a double-click: `npm run dev`, then open `/sound/`.

It starts by itself and starts over when it ends. Browsers hold sound back until
the page is touched, so the sound comes in with the first click or key, in step
with the picture. Space pauses, R restarts, F goes full screen.

A graphics card is expected. If the frame rate does not hold, the resolution
steps down until it does. Without WebGL 2 the page shows a still.

## Make a video

```sh
node scripts/sound/render.mjs the-art-of-sound.mp4 --maxrate 14000   # 1080p, 60 fps
node scripts/sound/render.mjs small.mp4 --width 1280 --fps 30
node scripts/sound/render.mjs part.mp4 --from 22 --to 28             # one scene
```

Needs `playwright` and `ffmpeg`. Every frame is drawn from its own timestamp, so
a slow machine takes longer but gives the same film. `--samples` is the number of
moments averaged into each frame for motion blur. An interrupted render picks up
where it stopped.

## How it is put together

The film is in `dist/sound/`; this folder holds the tools that make its sound and
video. There are no photographs, models, samples or recordings: every shape,
texture and sound is made in code.

| File | What it holds |
| --- | --- |
| `src/timeline.js` | the GSAP score: every scene writes its moves on one master timeline, which is then baked at 240 Hz so that any moment can be drawn directly |
| `src/s1-record.js` … `s8-emblem.js` | the scenes, in order (headphones and ribbons are both in `s5-chrome.js`) |
| `src/vinyl.js`, `letters.js`, `shared.js` | the record; the grooved lettering; the skyline, bars and backdrops that several scenes share |
| `src/instruments.js`, `art/*.js` | the seven illustrated instruments |
| `src/guitar3d.js`, `ribbons.js`, `headphones3d.js`, `stage3d.js` | the 3D guitar, the chrome ribbons, the headphones, and the studio lighting they reflect |
| `src/post.js` | colour split, zoom blur, bloom, print dots, paper, film grain and vignette |
| `src/kit.js` | palette, easing, noise and drawing tools |
| `src/film.js`, `main.js` | puts it together and draws any moment, with motion blur; the player |
| `score.mjs` | the soundtrack: drums, bass, chords, lead and every sound effect, synthesised sample by sample |

After changing the timing, rebuild the sound:

```sh
node scripts/sound/score.mjs sound.wav
ffmpeg -i sound.wav -c:a libmp3lame -b:a 256k dist/sound/assets/art-of-sound.mp3
```

## Corrected by hand

- Look: the final balance of colour split, print dots, bloom, grain and flash in
  `post.js`; reflections in `stage3d.js`; blur levels in `s1-record.js`.
- Lettering: the shape of the S; the typeface of the end title; the letters'
  height, lighting and echo rows in `s7-rhythm.js`; small print throughout.
- City: cloud bases, saucer roof, water tower, quay steps, and the light that
  spreads from the horizon at 10 s.
- Waveform: its rolling outline, and a fault that left the scene's camera, beat
  punches and exit standing still.
- Headphones: camera distance, the close-up on the ear-cup and the timing of the
  collapse. Emblem: how its pieces gather.
- Sound: every pitched part had been mixed in twice; also the balance of the
  lead, plucks and hi-hats, and the overall loudness curve.

Three.js 0.188 is in `dist/sound/vendor/` under its MIT licence. GSAP 3.15 is
there too, under GreenSock's [standard licence](https://gsap.com/standard-license).
Space Grotesk and Bodoni Moda are under the SIL Open Font License; the texts are
in `dist/sound/fonts/`.
