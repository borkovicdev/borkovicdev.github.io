# Portfolio – Viktor Borkovič

Static one-page site: `index.html`, `css/style.css`, `js/main.js`, `assets/`. No build step.

## Preview locally

```
cd portfolio
python -m http.server 8000
```

Open http://localhost:8000 (stop the server with Ctrl+C).

## Deploy to GitHub Pages

1. On GitHub, create a new public repository (e.g. `portfolio`, or `<username>.github.io` for a root domain).
2. Push the **contents** of this folder to the `main` branch:
   ```
   cd portfolio
   git init -b main
   git add .
   git commit -m "Portfolio site"
   git remote add origin https://github.com/<username>/<repo>.git
   git push -u origin main
   ```
3. In the repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**,
   branch `main`, folder `/ (root)`, Save.
4. After a minute the site is live at `https://<username>.github.io/<repo>/`
   (or `https://<username>.github.io/` for a `<username>.github.io` repo).

All paths are relative, so the site works both at a domain root and under `/<repo>/`.
`.nojekyll` tells GitHub Pages to serve the files as they are.

## Placeholders to fill in later

| What | Where | How |
|---|---|---|
| CV (PDF) link | `js/main.js`, `LINKS.cv` | Put the PDF into `assets/` and set e.g. `"assets/Viktor-Borkovic-CV.pdf"` |
| LinkedIn link | `js/main.js`, `LINKS.linkedin` | Full profile URL |
| GitHub link | `js/main.js`, `LINKS.github` | Full profile URL |

Links with an empty URL stay hidden (they appear in the hero and in the contact section once filled).
Without JavaScript the secondary links are not shown; the e-mail and the trailer link always work.

## Media in use

| What | File(s) | Notes |
|---|---|---|
| Hero loop | `assets/revenge-code/loop-chase.mp4` | Poster `poster.jpg` |
| Trailer poster (click-to-load) | `assets/revenge-code/poster.jpg` | 1280×720; the YouTube player loads only after a click |
| Revenge Code VR loops | `loop-shootout.mp4`, `loop-ship.mp4`, `loop-highway.mp4`, `loop-drone-hud.mp4` in `assets/revenge-code/` | 960×408, muted; posters `poster.jpg`, `still-1.jpg`, `still-2.jpg`, `still-3.jpg` |
| Roots of the Valley stills | `assets/roots/roots-1.jpg` … `roots-4.jpg` | 1600×814; three in-game captures without UI and one with the interface; shown until loops exist |

All loops are `muted loop playsinline preload="none"`: nothing is downloaded on page open. `js/main.js`
plays each loop only while it is on screen and pauses it off screen. Under `prefers-reduced-motion`
(and without JavaScript) loops do not autoplay and show player controls instead.

### Adding Roots of the Valley video

Save silent MP4 loops as `assets/roots/loop-1.mp4`, `loop-2.mp4`, `loop-3.mp4`, `loop-4.mp4`
(ideally 960×408 like the Revenge Code loops, a few seconds, under ~0.6 MB each, no audio track).
The page checks for them in order; loop N replaces still N (using that still as its poster) and the remaining
tiles keep their stills, so the grid stays 2×2 with 1–4 loops (same play-on-screen behaviour, also in the lightbox).
Once a loop replaces the last (zone-painting) image, the caption switches to its short version (`data-caption-short`).
Numbering must be continuous – checking stops at the first missing number, which shows up as one harmless 404 in the
browser console (none once all four exist). The file list lives in `data-loops` on `.shots__grid` in `index.html`.

### Lightbox

Every still and loop tile in the two project galleries opens larger in a native `<dialog>` (Esc, click outside or
the close button to close; arrow keys move within the same gallery; focus returns to the tile). The caption is the
image's `alt` / the loop's `aria-label`.

To replace an image, keep the file name or update `src`, `alt`, `width` and `height` in `index.html`.
Social preview: the custom 1200x630 image `assets/og-image.jpg` is referenced in `<head>` with the absolute
address `https://borkovicdev.github.io/assets/og-image.jpg` (`og:image` must be absolute). If the site address
changes, update the `LINK PREVIEW` block in `index.html`.

## Sound

The page has optional sound (`js/audio.js`, plain Web Audio API). It is **off until the visitor chooses**:
a first visit shows a small prompt at the bottom of the screen ("This site has sound") with *Turn sound on* and
*No thanks*. The answer is a click, so the browser lets the sound start at once. The choice is remembered in
`localStorage`: after "on", sound starts again on the next visit with the first click, tap or key press (or on
load where the browser already allows playback); after "no" the page stays silent and the prompt does not
come back. The **Sound** button in the header switches it at any time. Audio files are requested only when
sound actually starts.

**All sounds that ship today are synthesized placeholders** generated in the browser. Replace any of them with
a real file through `assets/audio/manifest.json`:

```json
{
  "hover": "hover.ogg",
  "click": "click.ogg",
  "click_roots": "click-wood.ogg",
  "amb_base": "ambience-base.ogg"
}
```

Put the files into `assets/audio/` and list them by slot. Slots that are missing from the manifest keep their
synthesized placeholder; files that are not listed are never requested. If a file fails to load or decode,
the placeholder is used.

| Slot | Plays when | Replacement file |
|---|---|---|
| `hover` | mouse enters a link, button, card toggle, project card, service item or video loop (max. one per 70 ms, never on touch) | very short tick, 20–60 ms, the quietest sound |
| `click` | a link or button is clicked (not a card toggle – that plays `open` / `close`) | under ~150 ms |
| `open` / `close` | an expandable card is opened / closed | under ~200 ms |
| `toggle_on` / `toggle_off` | sound is switched on / off | under ~300 ms |
| `copy` | the e-mail address was copied successfully | soft chime, under ~500 ms incl. decay |
| `section` | a new section reaches the middle of the screen – **switched off for now** (`SECTION_SOUND` in `js/audio.js`) | soft swell, ~250–400 ms |
| `trailer` | the YouTube trailer is started (all ambience then fades out while the trailer is on screen) | under ~800 ms |
| `amb_base` | the whole page while sound is on (calm pad); ~17 dB down under a project layer, so a project scene sounds like its own place | seamless loop, 20–40 s |
| `amb_revenge` | `revenge` scene (tense pulsing drone, rumble; the placeholder adds sonar pings and radio static every few seconds) | seamless loop, 20–40 s |
| `amb_roots` | `roots` scene (wind, water; the placeholder adds bird-like chirps) | seamless loop, 20–40 s |

#### Scene variants of the UI sounds

`hover`, `click`, `section`, `open` and `close` change character with the scene: neutral by default, wooden in
Roots of the Valley, military / modern HUD in Revenge Code VR. Each has two optional variant slots named
`<slot>_revenge` and `<slot>_roots`:

| Base slot | Revenge Code VR | Roots of the Valley |
|---|---|---|
| `hover` | `hover_revenge` – thin high digital tick | `hover_roots` – light, high wooden tick |
| `click` | `click_revenge` – tight confirm blip | `click_roots` – fuller, lower knock |
| `open` | `open_revenge` – rising two-tone HUD cue | `open_roots` – two knocks, rising |
| `close` | `close_revenge` – falling two-tone HUD cue | `close_roots` – two knocks, falling |
| `section` | `section_revenge` – short filtered sweep, a little harsher | `section_roots` – warm, darker swell |

`toggle_on`, `toggle_off`, `copy` and `trailer` sound the same everywhere.

Which scene a sound belongs to: a control inside a project card (`data-scene-zone` in `index.html`) always uses
that card's scene, so a button in the Roots card always sounds wooden. Everything else (header, navigation, the
`section` swell) follows the dominant scene, i.e. where the visitor has scrolled to.

Lookup order for a slot in a scene – a real file always wins over a placeholder:

1. file for `<slot>_<scene>` (e.g. `click_roots`)
2. file for `<slot>` (e.g. `click`)
3. placeholder for `<slot>_<scene>`
4. placeholder for `<slot>`

So supplying only `click` replaces the click in all three scenes; add `click_roots` / `click_revenge` to give
a scene its own version. In the default scene only the base slot is used. `hover` and `click` (files included)
get a small random pitch change of about ±3 % per play, so repeats do not sound identical.

All three ambience layers start together when sound is switched on and run as endless loops; scrolling only
changes how loud each one is. An ambience file is looped between its first and last audible sample, so the
silence an MP3 or AAC encoder adds at both ends does not become a gap. The loop itself still has to be cut
seamlessly (same material at the end and at the start).

Format: mp3 or ogg, mono or stereo. Ambient loops must loop without a gap or click. Files are played at unity
gain, so master them to the levels the placeholders use (measured sample peaks at the output):

| Layer | Peak level |
|---|---|
| UI one-shots (`copy`, `click`, `open`, `close`, `toggle_*`, `trailer`) | around −16 dBFS (the `hover` tick is quieter) |
| Scene variants (`*_revenge`, `*_roots`) | same as their base slot – a variant should not stand out against the neutral version; `hover_*` stays the quietest |
| Default bed (`amb_base`) | around −24 dBFS |
| Project scene (`amb_revenge` / `amb_roots`, bed underneath) | around −21 dBFS |

As loudness targets: UI around −18 LUFS short-term, ambience around −26 to −28 LUFS.
Everything passes through a gentle limiter; layers crossfade over ~1.5 s, sound pauses while the tab is hidden,
and turning sound off fades out and suspends audio. The video loops on the page always stay muted.

### Scenes

The page blends between three scenes – `default`, `revenge`, `roots` – continuously with the scroll position.
`js/main.js` computes three weights (sum 1) from where the viewport centre is relative to the two project cards:
1 well inside a card, a smoothstep ramp over a blend zone of 45 % of the viewport height centred on each card edge,
and a direct Revenge → Roots blend where the cards are adjacent. Card positions are cached (re-measured on resize /
layout changes), the weights are smoothed over ~200 ms so wheel steps and anchor jumps glide (no smoothing under
`prefers-reduced-motion`), and they are written to `--w-default`, `--w-revenge`, `--w-roots` and `--mix-rv` on `<html>`.

- Colours: every themed colour is a `color-mix(in oklab, …)` of the three palettes (`--d-*`, `--rv-*`, `--rt-*`
  in `css/style.css`). Browsers without `color-mix` fall back to a discrete switch with a 700 ms transition.
- Backdrops: the glow / scan-line layers take their opacity from the weights and drift slightly into place
  (no drift under reduced motion).
- Discrete bits follow the dominant scene with hysteresis: `<html data-scene>`, `theme-color`, the project-title
  marker and the `scenechange` event.
- Audio: a `sceneweights` event carries the smoothed weights; the ambient layers follow them continuously and the
  bed is ducked by up to ~17 dB in proportion to the project weights. UI sounds switch to their scene variants
  (see *Scene variants of the UI sounds* above).

Without JavaScript the page stays in the default theme.

## Privacy

No cookies, trackers or external scripts. The only external request is the YouTube player
(`youtube-nocookie.com`), loaded only after the visitor clicks Play.
