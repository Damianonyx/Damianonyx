# Joy to the World: a 45-second Christmas film

A real-time 3D film in Three.js and WebGL 2, served at `/christmas/`. It plays by itself, 16:9, with no controls and no text, and starts again after a short black.

| Time | What happens |
| --- | --- |
| 0–10 s | The camera glides through the village: children build a snowman, families swap presents |
| 10–20 s | Santa crosses the moon, flies over the forest and lands beside the tree |
| 20–30 s | A little green thief is caught by the snowman, and a snowball fight breaks out |
| 30–40 s | Santa forgives him; everyone dances round the tree under fireworks |
| 40–45 s | The camera rises over the whole village |

## Files

- `dist/christmas/js/film.js`: the shots, staging and cue times. `world.js`, `village.js`, `props.js`, `actors.js`, `cast.js`, `materials.js`, `fx.js` and `post.js` build what it films; `main.js` is the player. Every model and texture is generated in code.
- `dist/christmas/audio/joy.mp3`: the soundtrack, built by `soundtrack.py` from `score.py` (the arrangement) and `sfx.py` (effects and voices, all synthesised).
- `dist/christmas/vendor/three.module.min.js`: Three.js r186, MIT.

The picture is a pure function of time, so `film.frame(t)` always draws the same image. The music runs at 120 bpm in 2/4: one bar is one second.

## Sound and speed in the browser

Browsers may block sound until the page is touched. The film then starts silently and the music joins, in time, at the first tap, click or key press. It renders at 1920×1080 and lowers its internal resolution only if the graphics card cannot keep up.

Where WebGL 2 is missing, the page plays `dist/christmas/joy-to-the-world.mp4` instead. After changing the film, render it again as below with `--rate 4700k` and replace that file. `preview.jpg`, shown when the page is shared, is the frame at 33.6 seconds.

## Rebuild

```bash
# soundtrack: needs fluidsynth, musescore-general-soundfont, ffmpeg, numpy and scipy
python3 scripts/christmas/soundtrack.py

# 1080p60 MP4 with sound: needs playwright with Chromium, and ffmpeg
node scripts/christmas/render.cjs christmas.mp4 --gl default
```

Run `soundtrack.py` again after changing `THROWS` or `FIREWORKS` in `film.js`, because the effects read their cues from there.

## Credits

"Joy to the World" (tune ANTIOCH, Lowell Mason, 1836) is in the public domain, and this arrangement was written for the film. The instruments come from the MuseScore General SoundFont (MIT).
