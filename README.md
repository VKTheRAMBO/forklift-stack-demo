# Forklift Stack: kids' STEM mini-game (demo)

**Play it:** https://vktherambo.github.io/forklift-stack-demo/ (works best on a tablet in landscape)

A short, playful HTML5 mini-game for a kids' robotics / STEM showroom. A robot drives a forklift; kids pick up crates and stack them on shelves.

- **Level 1, Colors:** match each crate to the shelf with the same color *and* shape (works for color-blind kids too).
- **Level 2, Big & small:** heavy boxes go at the bottom. Putting a big crate on a small one makes it wobble and shows a picture hint.
- **Level 3, Both:** color sorting plus weight order.
- **Free play:** endless crates; a full shelf gets shipped off by a crane and the counter goes up.

## Built for kids, kiosks and tablets

- No reading needed: picture hints, a pointing hand after a few seconds of no progress, big touch targets.
- No "game over": mistakes only change the star rating (3 stars for none, 2 for up to two).
- Taps made while the forklift is still moving are remembered, so impatient taps aren't lost.
- **Kiosk mode** (`?kiosk=1`): returns to the start screen after 45 s without a touch and clears stars each session.
- **Staff settings:** press and hold the gear (top right of the start screen) for 1.5 s to toggle sound or reset stars.
- Plain HTML5 canvas + JavaScript, no libraries, no downloads after the first load, about 40 KB. Sounds are generated in the browser (no audio files).
- Sends `level_start`, `mistake`, `level_complete` and `shipped` events to `window.dataLayer` and to a parent page via `postMessage` (no personal data).

## URL options

| Option | What it does |
|---|---|
| `?level=1`, `2`, `3` or `free` | Skip the start screen |
| `?kiosk=1` | Kiosk mode (45 s idle reset, stars not saved) |
| `?idle=90` | Idle reset after 90 seconds |
| `?debug=1` | Exposes `window.__fs` for automated testing |

## Run locally

```bash
python3 -m http.server 8766 --directory .
```

Then open http://localhost:8766.

Demo project by Vishwadeep K. Original code and art, drawn in code. Not affiliated with any company.
