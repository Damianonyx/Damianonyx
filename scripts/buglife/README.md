# Bug Life: War of the Four Colonies

A 180-second 3D animated war film. Four insect civilisations fight over the last green ground in a forest killed by drought. Everything on screen is modelled, rigged, animated, lit and scored by the code in this folder; there is no stock footage, scanned texture or downloaded model.

| Time | Chapter | Shots |
| --- | --- | --- |
| 0–15 s | Invasion: Vex's swarm falls on the Golden Hive | S01–S06 |
| 15–35 s | Warning: a scout reaches General Rhex | S07–S13 |
| 35–55 s | Earth Kingdom: Commander Torr waits under his towers | S14–S19 |
| 55–85 s | First great battle: ants against the termite fortress | S20–S28 |
| 85–110 s | Death from above: the swarm arrives, the bees strike back | S29–S36 |
| 110–135 s | Unlikely alliance: Aurelia lands beside Rhex | S37–S43 |
| 135–165 s | Final battle: the trap, the duel, the surrender | S44–S54 |
| 165–180 s | Victory: silence, the banner, one ordinary garden tree | S55–S59 |

## What is where

| Path | Contents |
| --- | --- |
| `dist/buglife/bug-life.mp4` | The finished film, 1080p60 |
| `scripts/buglife/verification.json` | Test results for both MP4 files: length, frame rate, frame count, picture order, sound offset |
| `dist/buglife/index.html` | The film drawn live in the browser with Three.js, served at `/buglife/` |
| `dist/buglife/characters.html` | The eleven characters with all their movements, to turn round and download |
| `dist/buglife/characters/*.glb` | Those rigged, animated characters |
| `dist/buglife/poster.jpg`, `thumbnail.jpg` | Poster (2:3) and thumbnail (16:9) |
| `scripts/buglife/blender/` | Editable Blender files: one per civilisation, plus a sample film shot |
| `scripts/buglife/film/` | Models, rigs, sets, shots, renderer and assembly |
| `scripts/buglife/audio/` | Dialogue, score, effects and mix; `stems/` holds the four finished stems and `lines/` every spoken line |
| `scripts/buglife/web/` | Capture, packing and source of the browser version |

## How the film is made

- **Characters** (`insects.py`, `sdf.py`): each insect is built from separate shell plates, the way real ones are, sculpted from distance fields. Compound eyes have facets; wings have veins and let light through; bees have real fur strands.
- **Rigs** (`rig.py`, `acts.py`): six legs with two-bone IK to planted feet, plus antennae, mandibles, jaw, eyelids, abdomen and wings. Crowds and heroes use the same solver, so a soldier in the far ranks walks as correctly as the general.
- **Shots** (`shots_*.py`, `stage.py`, `common.py`): one function per shot holds its camera, lights, performances, crowd simulation and sound cues.
- **Picture** (`bl.py`, `post.py`): Blender Cycles path tracing, then motion-exact temporal accumulation, denoising, volumetric light, dust, motion blur, bloom and grade.
- **Sound** (`audio/`): effects are cued by the animation itself, so an impact is heard on the frame it is seen, panned and dimmed by its distance from the camera. Mouths follow the recorded voices.

### Rendering, stated plainly

The film was rendered on a four-core machine without a graphics card. Each of the 10,800 frames is its own Cycles render: one jittered sample per pixel at 1440×810. `post.py` then combines it with earlier frames, following the exact movement of every part, and reconstructs 1920×1080. No frame is a copy or an in-between of its neighbours. With a graphics card, raise the quality with `--spp` and `--rs 1` (full resolution).

## Blender files

- `crimson_legion.blend`, `earth_kingdom.blend`, `black_swarm.blend`, `golden_hive.blend`: armatures, IK foot handles (raise their influence to 1 to pose by hand), film materials, and actions for rest, walk, run, talk, attack and fall, plus hover, fly and dive for the winged ones. The leaders also carry their performances from the film as actions named `film_Sxx`.
- `S09.blend`: a whole shot with set, lamps, animated camera and animated leader; crowds stand in the pose of one frame. Make any other shot the same way with `python film/export.py scene <folder> S52` (large battles come to 90–150 MB, which is why only one is kept here).

## Rebuild

Needs Python 3.13, `ffmpeg`, `fluidsynth`, the MuseScore General soundfont (`BL_SF`), and the Kokoro voice model.

```bash
pip install -r requirements.txt
export BL_TEX=work/tex BL_CACHE=work/cache BL_VOICE=work/voice
python film/texgen.py work/tex                                             # textures and skies
python audio/voices.py kokoro.onnx voices.bin work/voice                   # dialogue and mouth curves
python film/render.py S07 --at 20,110 --scale .34 --out work/preview       # look at two frames of one shot
python film/farm.py work/frames 2                                          # the whole film; stop and restart freely
python film/render.py all --events --out work/ev                           # sound cues
python audio/score.py work/music
python audio/mix.py work/ev work/voice work/music work/mix
python film/assemble.py work/frames work/mix/mix.wav work/out              # both MP4s and their verification
python film/poster.py poster poster.jpg && python film/poster.py thumb thumbnail.jpg
```

Frames are numbered by film time, `00000.jpg` to `10799.jpg`, in one folder per shot. Finished frames are never rendered again, so a stopped render carries on where it was; delete a shot's folder to render it afresh.

```bash
python film/export.py takes work/takes.pkl                                 # record the leaders' performances
python film/export.py blend work/blend work/takes.pkl
python film/export.py glb work/glb work/takes.pkl
python web/capture.py work/web all && web/build.sh work/web dist/buglife   # browser version
```

## Browser version

The soundtrack is the clock. Shots load three ahead and are thrown away afterwards; motion is unpacked in a worker. It plays the same choreography, cameras and lighting as the film with lighter meshes, shadow maps instead of traced light, and thinner crowds in the distance. It lowers its internal resolution when the graphics card cannot keep up, and offers the MP4 where WebGL 2 is missing. Space pauses, the arrow keys jump five seconds, F fills the screen.

## Credits

Voices are synthesised with [Kokoro](https://github.com/hexgrad/kokoro) (Apache-2.0) and shaped per character. The score is composed in `score.py` and played by FluidSynth with the MuseScore General soundfont (MIT). Titles are set in Cinzel (SIL Open Font License, in `film/font`). [Three.js](https://threejs.org) is MIT. Everything else is original.
