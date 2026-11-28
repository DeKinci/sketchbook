# Release 6 — endpoint handles

## What changed

- **Drag line and arrow endpoints.** Select a single line or arrow and it now shows a round handle at each end. Dragging a handle moves only that end. Drop it on a shape and the end attaches to that shape (the shape glows while you drag). Drop it in empty space and the end comes loose. Each drag is one undo step. Dragging the body of the line still moves the whole connector. The library ships this as `markup-board` 0.2.0, with a new reducer action, `moveEndpoint`.
- **Sketchbook is now its own repository.** The drawing board library and the Sketchbook app now live in a standalone pnpm monorepo:
  - The board is published publicly on npm as **`markup-board`** (MIT). Its README, licence and changelog are new, and its package exports only the built `dist/`.
  - CI (`.github/workflows/ci.yml`) runs typecheck, unit tests, the build, a check of what the npm package contains, browser tests and a Docker image probe. It publishes any unpublished `markup-board` version from `develop` through npm trusted publishing.
  - The app at draw.mar.so has a committed Coolify deploy bundle in `infra/sketchbook/` (Dockerfile, nginx config, runbook and tests).

## Fixes made during the release

None. The two tasks fit together: the endpoint-drag work already imports the renamed `markup-board` package, it carries its own version bump and changelog entry, and no references to the old `@dorodango/draw-board` name remain.

## Known issues / follow-ups

- **This release was already live before the release ran.** Landed `develop` is pushed to GitHub automatically. CI passed at `cd0d9ce`, `markup-board` 0.2.0 is on npm (tagged `markup-board@0.2.0`), and draw.mar.so was rebuilt from that push. This release adds only this note on top.
- **There are no ship notes yet (`.doro/ship.md`).** The deploy facts were taken from `infra/sketchbook/README.md`: Coolify Cloud, app `38ombcw5x7cme9er1kjyl95c`, which auto-deploys on every push to `develop`.
- **CI runs on every `develop` push**, and `develop` is both trunk and the release branch here. The release policy says not to auto-run CI on trunk, but this project's npm publish depends on that trigger. A person should decide whether to keep it.
- **No Coolify API token on the release machine** (`$COOLIFY_TOKEN` is unset). Deploys work only through the GitHub App's auto-deploy. Without the token the release agent cannot trigger a manual redeploy, and it cannot roll back to an older commit either, because Coolify builds the branch head.
- `build-info.json` reports `commit: "unknown"` on Coolify builds. Because of that, the deploy check confirms the build is newer than the release commit's timestamp. It cannot match the sha.

## Tasks

- Drag line/arrow endpoints
- Standalone sketchbook monorepo
