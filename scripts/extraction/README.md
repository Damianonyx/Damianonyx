# Last Extraction

A third-person zombie survival game in the browser, drawn live with Three.js and
WebGL 2. You are dropped into an evacuated city, find the people who were left
behind, carry them out on your shoulder, bring the power back and face the thing
that nests on the landing pad.

An AI model test: **Ling-3.3-flash** wrote the code, module by module, from
written briefs. Claude directed, tested, measured and sent corrections back.
[What was not written by Ling](#who-did-what) is listed below.

## Play it

Served at `/extraction/`. It uses ES modules, so it needs a web server rather
than a double-click: `npm run dev`, then open `/extraction/`.

A graphics card is expected. Quality (low, medium, high) can be changed in the
settings; the resolution steps down by itself when the frame rate drops.

| Keyboard and mouse | |
| --- | --- |
| `W` `A` `S` `D` | move |
| `Shift` | sprint |
| `C` or `Ctrl` | crouch |
| `Space` | jump, climb |
| mouse, left, right button | look, fire, aim |
| `R` | reload |
| `1` `2` `3` or wheel | rifle, shotgun, pistol |
| `G`, `V` | grenade, melee |
| `H` | medkit |
| `F` | flashlight |
| `E` (hold) | interact, lift, put down |
| `Esc` | pause |

On a touch screen the left half is a movement stick, the right half looks
around, and buttons appear for everything else. While firing or aiming, the view is
drawn to the nearest visible enemy close to the crosshair, which turns red on a
target. There is gamepad code as well, but
it has not been tried with a real one.

## The mission

1. Reach the Freshway supermarket.
2. Find Maya in the storeroom.
3. Carry her to the evacuation tent.
4. Search the hospital for the two people still inside.
5. Start the generator at the checkpoint.
6. Defeat the Harbinger, a winged mutant, on the landing pad.
7. Hold out until the helicopter lands, climb in and fly out in the open door.

Every step is a checkpoint. The light moves from midday to night along the way.

## Record the demo

```sh
node scripts/extraction/record.mjs --out demo-45s.mp4                # 6 scenes, 45 s
node scripts/extraction/record.mjs --film long --out demo-90s.mp4   # 11 scenes, 90 s
node scripts/extraction/record.mjs --stills 2,14,24,38              # single frames only
```

Needs `playwright` and `ffmpeg`. The video is the running game: an automated
player (`src/demo/bot.js`) feeds the same input the keyboard does, enemies,
physics and damage are simulated as always, and the sound is what the game
played. The game clock advances exactly 1/30 s per picture, so a slow machine
takes longer but gives the same film.

What is staged, so nobody has to guess:

- Both films are cuts between points of the mission, not one continuous run. The
  long one has the six scenes of the short one and five more: the chase through
  the alley, the hospital, the defence of the checkpoint, the dive of the boss
  and the flight out.
- Camera moves, the order of the scenes and where enemies stand at the start of
  a scene are directed (`src/demo/demo.js`, `src/demo/scenesLong.js`). In the
  long film the attacks of the boss and the lightning are cued as well.
- To fit a whole fight into a few seconds, the boss enters the demo with 1,500
  health instead of 6,500 (2,090 in the dive scene), and a few of the infected
  are weakened. In the game they are not.
- In the demo the soldier aims from his own eyes instead of through the camera,
  so the camera is free to move. In the game you aim with the crosshair.
- Picture and sound are recorded in separate passes of the same run. The
  recorder compares the state of the game for every picture and reports any
  difference.
- The published videos were drawn on a processor without a graphics card, frame by
  frame. They say nothing about the frame rate on your machine.
- Not every scene was recorded with the very last version of the game. The
  arrival, the supermarket, the rescue and the generator are older than four
  repairs: the flashlight gave no light, the light of a muzzle flash never went
  out, the backs of two signs were mirrored, and leaping infected hung upright in
  the air. The barrier vault, the first half of the hospital, the defence of the
  checkpoint and the dive of the boss are older than one: lights in the fog now
  fade instead of switching. The picture there can look slightly different from
  the game as it is now.

## What was tested

- **The whole campaign, start to finish, three times.** The automated player won
  with each of the three random seeds it was given, with 3 of 3 civilians each
  time: 12:43 minutes and 80 kills, 18:31 and 83, 11:30 and 67. An earlier round
  got stuck for good at the generator, a bug a player could have hit too; it is
  fixed, and all three were played again afterwards. After the repair of the
  controls, all three were won once more: 15:24 and 95 kills, 12:35 and 89,
  9:55 and 53.
- **The boss fight on its own**, three seeds, won each time. He used to stay on
  the ground because the dive did not work; it is repaired, and he dived in all three.
- **Keyboard and mouse** in a real browser: moving, sprinting, jumping,
  crouching, firing, aiming, reloading, switching weapons, grenade, melee,
  flashlight, pause menu.
- **Dying and retrying**: the retry screen appears and the checkpoint restores a
  living player with full health.
- **Touch** in an emulated phone (844 x 390): stick, looking around, buttons,
  weapon switching, pause. Not on a physical phone.
- **Starting up**: a loading screen in plain HTML is visible before any script
  runs, shows progress, and names the reason if the start fails (tried with a
  missing file, no WebGL 2 and a lost graphics context). The game also starts in
  WebKit, the engine behind Safari (WebKitGTK 2.52).
- **Aiming on a touch screen**, thumb on the fire button and no other help, 18
  shots each: 15 hits on an infected straight ahead at 12 m, 16 on one 12 degrees
  to the side at 6 m, 9 on one 5 degrees to the side at 20 m. The first version
  scored 0, 0 and 1: up and down were reversed, a short swipe spun the view
  many full circles, and there was no aim assist. The videos were made before
  this; their automated player steers the aim directly, but the soldier still
  carries the gun lower in them than in the game now.
- **Not tested:** the frame rate on a real graphics card (the machine used for
  this had none) and a physical phone.

## How it is put together

The game is in `dist/extraction/`; this folder holds the tools that make its
models and the video. There are no downloaded models, textures or sounds: all of
it comes out of code.

| Path | What it holds |
| --- | --- |
| `src/core/` | maths, seeded random numbers, input, quality steps |
| `src/gfx/` | HDR pipeline (occlusion, reflections, fog, depth of field, bloom, grade), sky, lights, wet materials |
| `src/world/` | city plan, facades, interiors, street dressing |
| `src/physics/`, `src/nav/` | collisions, ragdolls, path finding |
| `src/player/`, `src/weapons/`, `src/items/` | soldier, camera, guns, inventory |
| `src/actors/` | skeletons, infected, civilians, boss, helicopter |
| `src/mission/` | objectives, checkpoints and the director that paces the waves |
| `src/fx/`, `src/audio/` | particles, blood, weather; synthesised sound |
| `src/ui/` | HUD, menus, touch controls |
| `src/demo/` | the automated player and the directed demo |
| `models/*.bin` | the baked models |
| `scripts/extraction/bake/` | the sculpting tool that makes them |
| `scripts/extraction/record.mjs` | the video recorder |

### Models

Characters, vehicles and props are sculpted as signed distance fields in code,
turned into meshes, bound to a skeleton and simplified into three levels of
detail:

```sh
npm install --no-save meshoptimizer
export MESHOPT=$PWD/node_modules/meshoptimizer
cd scripts/extraction/bake
node bake.mjs                    # everything
node bake.mjs soldier boss       # only these
node bake.mjs soldier --draft    # quick and coarse
```

## Who did what

Ling-3.3-flash wrote every module above, the models, the sounds, the recorder and
almost all corrections. Edited by hand:

- `bake/mesher.mjs`: the size factor in the model header (`1 / size`), which was
  applied twice.
- `bake/sculpt.mjs`: cloth layers are solid down to the body unless they ask to be
  a shell.
- Six files had stray marker lines from the editing tool removed; no code changed.
- `player/aimAssist.js`: shots are measured against the view including recoil, and
  the hook in `player.js` (a bracket, the import path); the spread factor while
  the assist holds a target.
- The three.js import path in every module: a script replaced `'three'` with the
  relative path, so no import map is needed.

Everything else, including the direction of the demo, went back to Ling as a
written brief. A short clip supplied by the owner set the visual target (light,
mood, level of detail); no names, logos, places or characters were taken from it.

## Licences

Three.js r186 and the meshoptimizer decoder are included in
`dist/extraction/vendor/` under their MIT licences.
