# Geek’s Corner of the Internet

The personal portfolio of **DAMIANONYX**.

I write about AI, RWA and emerging technology, research emerging systems and build things while figuring out how they work.

My work sits around AI, Web3, technical writing, research, storytelling and the occasional experiment that probably started with “I wonder if I can build this.”

## Overview

A responsive, single-page portfolio with a black and white pixel identity, readable typography and subtle motion. It brings together my writing, research, experiments and builds.

## Features

- The Damianonyx name reveal fades into a single greeting with sound where autoplay is allowed. Tapping the loader starts the greeting with sound immediately. If the browser blocks audio, the wave plays muted and a tap on the portrait plays the voice. Replay starts the greeting with sound. The portrait docks in the navigation on scroll.
- A welcome greeting that cycles through English, Spanish, French, Chinese, Japanese, German, Turkish and Pidgin. Tap to pause or resume; scrolling pauses it.
- An About section with a separate personal philosophy card.
- An animated “My content” card featuring six topics: AI models, Large language models, RWA (Real World Assets), Technical writing, Crypto/blockchain and Open-source software.
- An archive of three folders, one per category, with work covers peeking out. Opening a folder brings out a mini folder for each work, linking to the work and to its repository where there is one.
- An AI Model Tests section with a card for each model tried: what was tested, where it ran, and links to the write-up and its repository where there is one. The cards form a fanned deck to page through with the arrows, arrow keys or a swipe; without JavaScript they are a grid.
- Projects I’ve worked with as a wheel of cards that turns one card at a time; drag it, step it with the buttons or tab through it. Each card links to the project’s X profile. Reduced motion shows a plain grid instead.
- An audience visualisation based on the supplied three-month impressions snapshot.
- A Socials section with X, Medium, Substack and GitHub, followed by Get in touch with email and Telegram.
- A closing “Let’s Bloom” flower animation, revealed on activation.
- Light and dark themes that follow the device setting until the visitor picks one, then remember that choice.
- Responsive mobile layouts, keyboard controls, visible focus states and reduced-motion support.
- Favicons, an Apple touch icon and social-sharing metadata.

## Christmas Film

A 45-second 3D Christmas film made with Three.js and WebGL lives at `/christmas/`. It is not linked from the portfolio. See [scripts/christmas](scripts/christmas/README.md) for how it works and how to rebuild it.

## Selected Work

The archive contains exactly three categories:

1. AI projects and Builds I've made in the past.
2. Research Thesis
3. Web3 articles.

Hands-on tests of AI models have their own section below the archive.

## Technology

| Tool | Purpose |
| --- | --- |
| HTML | Page structure and content |
| CSS | Layout, themes and animations |
| JavaScript | Interactions and playback controls |
| HTML video | Pixel greeting with sound and the Bloom animation |
| Canvas | Audience visualisation |
| Vite | Local development server |

## Run Locally

Install Node.js and npm, then download or clone this repository and open a terminal in its root directory.

Install the dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

Open the local address printed in the terminal.

To check the JavaScript syntax:

```bash
npm run check
```

## Project Files

| Path | Contents |
| --- | --- |
| `dist/index.html` | Portfolio content, links and metadata |
| `dist/style.css` | Responsive layout, themes and visual styles |
| `dist/app.js` | Greeting, portrait, topic card, archive, audience and flower interactions |
| `dist/orbit.js` | The projects wheel |
| `scripts/` | Generators for the original portrait, the projects wheel cards and the globe's land mask |
| `dist/assets/` | Images, fonts, icons and animation assets |
| `dist/universe/` | “Time and the universe”, a looping Three.js film served at `/universe`; see `scripts/universe/README.md` |
| `dist/island/` | “The island”, a 45-second Three.js film served at `/island`; see `scripts/island/README.md` |
| `dist/miami/` | “Miami Velocity”, a Three.js street racing game served at `/miami`; see `scripts/miami/README.md` |
| `dist/engine/` | “How a car engine turns fuel into motion”, an interactive Three.js cutaway served at `/engine`; see `scripts/engine/README.md` |
| `dist/m4/` | “The engineering behind a BMW M4”, an interactive Three.js exploded view served at `/m4`; see `scripts/m4/README.md` |
| `dist/aeroplane/` | “How an aeroplane stays in the air”, an interactive Three.js flight simulation served at `/aeroplane`; see `scripts/aeroplane/README.md` |
| `dist/midnight/` | “Midnight rain”, a 45-second Three.js film served at `/midnight`; see `scripts/midnight/README.md` |
| `dist/extraction/` | “Last Extraction”, a third-person Three.js zombie survival game served at `/extraction`; see `scripts/extraction/README.md` |
| `dist/buglife/` | “Bug Life: War of the Four Colonies”, a three-minute 3D animated war film, its live Three.js version and its rigged characters, served at `/buglife`; see `scripts/buglife/README.md` |
| `dist/site.webmanifest` | Web app metadata |
| `package.json` | Dependencies and development commands |
| `vite.config.js` | Development server configuration |

The `dist/` directory contains the editable website files and is the root served by Vite.

## Updating the Portfolio

- Edit text, project entries, image references and contact links in `dist/index.html`.
- After adding a project with a new logo, run `python scripts/generate-project-cards.py` to make its wheel card.
- Add new images to `dist/assets/` and provide meaningful alternative text.
- Adjust layout and appearance in `dist/style.css`.
- Adjust animation and interaction behaviour in `dist/app.js`.
- Keep article titles, descriptions and destinations aligned with the supplied work.

## Static Hosting

The portfolio can be served as a static website using `dist/` as the publish directory. The current files do not require a separate production build.

If the website moves to another domain, update the canonical URL and absolute social-sharing URLs in `dist/index.html` to match the new address.

## Connect

- [X — @GeekyDamian](https://x.com/GeekyDamian)
- [Telegram — @CallmheDamian](https://t.me/CallmheDamian)
- [Medium](https://medium.com/@damianonyx)
- [Substack](https://substack.com/@geekydamian)
- [GitHub](https://github.com/Damianonyx)
- [Email — Abayomiekundayo9568@gmail.com](mailto:Abayomiekundayo9568@gmail.com)

---

**One Last thing, Let's Bloom**
