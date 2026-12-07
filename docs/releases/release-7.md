# Release 7 — glue: overlap rides

## What changed

- **Touching no longer glues.** Pieces that only touch now move on their own. A list of separate text lines, or cards placed edge to edge, can each be dragged without taking their neighbours along.
- **Things lying on top ride along.** If a smaller piece sits on a bigger one, dragging the bigger one carries the smaller one. "Sits on" means it reaches at least 12 px into the bigger piece. Pieces of equal size stay independent. A piece fully inside another one always rides.
  - A pen stroke is judged by its ink, not by its bounding box. A long diagonal line, an L-shaped bracket, or a stroke that only grazes a corner no longer drags along a card it happens to span. A stroke that crosses a piece, or a ring drawn around it, still rides.
  - A ring or frame drawn around several pieces moves only when all of them move. A frame around a list stays put when you drag one line out of it. A ring around a single card still follows that card.
- **Hold ⌘ (Ctrl on Windows/Linux) to attach.** Hold the key when you drop a dragged piece, finish drawing, or place a text or image, and the piece attaches to a border it touches, inside or outside. The glow that shows what it will attach to appears only while the key is held.
  - An attached piece follows its target whatever their sizes. Drop it again near the same target and it stays attached. Drag it out of reach and it comes loose.
  - ⌘-click on a group member still deep-selects it.
  - Double-click captions are attached this way automatically.
  - The shortcut list has a new entry for it.
- **Speed.** Starting a drag that carries most of a large board is fast again, and overlap checks on boards with large groups of strokes are quicker.
- **Library.** `markup-board` 0.3.0, 0.3.1 and 0.3.2 carry this change. It has new exports: `OVERLAP_DEPTH`, plus an `explicit` flag on attachments. Only explicit attachments drag. Attachments saved by older versions are dropped the next time their piece moves. `attachAt`, `endDraw`, `reattach` and `addShapes` have new parameters. The CHANGELOG has the details.

## Fixes made during the release

None. The batch is one feature, built over six commits, and its parts fit together. The editor, canvas, keymap, docs and tests all use the new attach API the same way, and nothing still calls the old signatures. The first commit's CI run failed two browser tests, and the next commit updated them. CI has passed on every commit since then.

## Known issues / follow-ups

- **This release was already live before the release ran.** Landed `develop` is pushed to GitHub automatically. CI passed at `e3e6ed5`, `markup-board` 0.3.2 is on npm, and draw.mar.so was rebuilt from that push. This release adds only this note on top.
- **There are no ship notes yet (`.doro/ship.md`).** The deploy facts were taken again from `infra/sketchbook/README.md` and `.github/workflows/ci.yml`.
- **CI runs on every `develop` push**, and `develop` is both trunk and the release branch here. The npm publish depends on that trigger, so whether to keep it is a person's decision. Still open from release 6.
- **There is no Coolify API token on the release machine.** Deploys happen only through the GitHub App's auto-deploy, so neither a manual redeploy nor a rollback to an older commit is possible from here. Still open from release 6.
- `build-info.json` reports `commit: "unknown"` on Coolify builds, so the deploy check compares build time with the commit time. It cannot match the sha.

## Tasks

- Glue: overlap rides, ⌘ attaches
