# Sandboxels Mod API — Source Findings

Source: https://github.com/R74nCom/sandboxels (branch `main`), read on 2026-12-03.
Main game code is inline in **`index.html`** (the repo has no `script.js`). Version string in page: `1.13.2`.
All names below were verified in that file, not guessed.

## Verified global names

| Thing | Real name / usage |
|---|---|
| Elements list | `elements` — a plain object keyed by element id, e.g. `elements.sand`. Each value has `color`, `behavior`, `category`, `state`, `density`, `hidden`, etc. |
| Pixel grid | `pixelMap` — 2D array, `pixelMap[x][y]` is a `Pixel` instance or `undefined`. Rebuilt by `clearAll()`. |
| Create pixel | `createPixel(element, x, y)` — accepts an element id string (or an array, picks one at random). Constructs `new Pixel(x, y, element)`; the constructor writes `pixelMap[x][y] = this`, so placement is immediate/visible. Pushes to `currentPixels`. Respects `maxPixelCount`. |
| Delete pixel | `deletePixel(x, y)` — sets `pixel.del = true`, fires `elements[...].onDelete`, then sets `pixelMap[x][y] = undefined`. |
| Pause / play | Global boolean `paused`; function `togglePause()` flips `paused` and updates the `#pauseButton` "on" attribute. There is no `play()`/`pause()` function. To force state: set `paused = true/false` then call `checkPause()`. |
| Grid size | Globals `width` and `height` = **last valid index**, set in `resizeCanvas()`: `width = Math.round(canvasWidth / pixelSize) - 1`. Valid coords are `0..width` and `0..height`, i.e. `(width + 1) × (height + 1)` pixels. Canvas element is `#game`. |
| Toolbar buttons | The div `#controls` holds `.controlButton`s (`#pauseButton`, `#resetButton`, `#modsButton`, ...). `#categoryControls` holds category buttons; each category's element buttons live in `#category-elements`. Mods add a toolbar button by creating/inserting a button into one of these, e.g. `document.getElementById("pauseButton").insertAdjacentHTML("beforebegin", "...")` (this is exactly how the built-in FOOLS button is inserted), or `document.getElementById("categoryControls").appendChild(btn)`. |
| Element buttons | `createElementButton(elementId)` builds and appends the element's button; `document.getElementById("elementButton-"+id)` to get it. Categories via `createCategoryDiv(category)`. |

## Other useful / verified

- `changePixel(pixel, element)` — convert an existing pixel in place.
- `isEmpty(x, y)` / `outOfBounds(x, y)` — bounds helpers.
- `pixelTicks` — global tick counter (increments each simulated frame).
- `doFrame()` — advance exactly one frame (used by the `>` button).
- `clearAll()` — wipes `pixelMap`, `currentPixels`, resets `pixelTicks`, runs `runAfterResetList`.
- Mod hooks: `runAfterLoad(fn)` (pushes to `runAfterLoadList`), `runAfterReset(fn)`, `runEveryTick(fn)`, `runPerPixel(fn)`, `logMessage(text)`.
- Mod loading: `addMod(url)`; enabled mods persist in `localStorage["enabledMods"]`. A mod is just a `<script>` loaded after the game, so all the globals above are in scope. Mods can be absolute `https://...` URLs.

## Implications for sandboxels-ai.js

- Use `elements` (object keys) for `list_elements`.
- Place with `createPixel(id, x, y)`; erase with `deletePixel(x, y)`.
- Bounds-check against `0..width`, `0..height`; report grid size as `(width+1) x (height+1)`.
- Pause: `paused = true` / `paused = false`, then `checkPause()`.
- "wait(ticks)": advance with `doFrame()` while temporarily forcing play, or hook `pixelTicks`.
- clear_all: call `clearAll()`.
- UI: append our floating button/panel to `document.body`; no dependency on internal toolbar IDs.
