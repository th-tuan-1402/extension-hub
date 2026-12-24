# AGENTS.md — rules for coding agents working on Lens Hub

Project overview and usage: [README.md](README.md). Module contract: [docs/MODULES.md](docs/MODULES.md).
Storage / sync: [docs/SYNC.md](docs/SYNC.md). Hub + satellite extensions: [docs/adr/0001-satellite-extensions.md](docs/adr/0001-satellite-extensions.md).

## Layout

Monorepo (npm workspaces): `packages/hub` (the core extension; its modules in `src/modules/<id>`), `packages/sat-<bundle>`
(satellite extensions, each hosting one or more modules in `src/<id>/`: `ai`, `learning-jp`, `learning-en`),
`packages/shared` (protocol, satellite runtime, UI helpers — not an extension), `packages/app` (the Android / iOS
app: the all-in-one hub in a Capacitor WebView — [packages/app/README.md](packages/app/README.md)). Build, bump, pack and
E2E run from the repository root (`scripts/`, `test/e2e/`, `test/app/`). Packages import each other by relative path.

## Version — bump on every commit

Every commit raises the version of each extension it changes, in the same commit:

```bash
npm run bump -- patch                    # the hub (default); or minor / major / X.Y.Z
npm run bump -- minor --pkg sat-learning-jp # a satellite bundle
npm run bump -- patch --pkg app             # the Android / iOS app (a change in packages/app or its native parts)
```

`scripts/bump.mjs` writes the package's version to its `manifest.json`, `package.json` and its
`package-lock.json` entry (the hub's version is also the root `package.json` / lock version); never edit them by
hand. A change in `packages/shared` ships inside every extension: bump the hub, and each satellite whose behaviour
changes.

| Level | When |
|---|---|
| `minor` | a new feature, module, setting or visible behaviour (`feat`) |
| `patch` | a fix, refactor, performance, docs, tests, tooling, chore |
| `major` | only when the user asks (e.g. a first public release, or a data format that needs a migration) |

- One commit = one bump, even when it mixes changes: take the highest level that applies.
- Several commits pushed together: each one has its own bump.
- Chrome accepts 1–4 dot-separated integers only: no `-beta`, no build suffix.
- Put the new version at the end of the commit subject, e.g. `annotate: excluded pages (v0.5.0)`.
- GitHub releases come from merges into `master` (see Release); by hand only when the user asks. Notes in
  Vietnamese, grouped like the settings menu (Tra từ · Trên trang · Học · Dữ liệu · Chung).

## Release

**Automatic:** merging a PR into `master` runs CI; when the tests pass, its `release` job (`.github/workflows/ci.yml`) packs the
minified hub + satellites and publishes release `v<hub version>` with the zips attached and notes from
`scripts/release-notes.mjs` (Vietnamese, commits since the previous tag grouped like the settings menu).
Nothing is released when that tag already exists, so the bump rule above is what triggers a release.
The same run builds the Android / iOS app (`app` job = `.github/workflows/app.yml`) and attaches its files
(`lens-hub-app-v<app version>-debug.apk`, `-ios-simulator.zip`, `-ios-unsigned.ipa`) to that release; when the release
already exists (only the app was bumped) the files it lacks are added. A failed app build does not block the release: the files that were built (e.g. the APK when no macOS runner was free) are attached, the rest after a retry.
Retry / release by hand: Actions → CI → Run workflow on `master`. Edit the notes on GitHub afterwards if needed.

**By hand** (only when the user asks, e.g. a release from another branch):

1. Tests pass on the commit to release (unit + E2E).
2. `gh release create vX.Y.Z --target <full sha> --title … --notes-file …` (`--target` needs the full SHA).
3. `PACK_OUT=<folder with room> npm run pack -- --upload`: minified build (`HUB_MINIFY=1`) + `lens-hub-vX.Y.Z.zip`
   and one `lens-hub-<id>-vA.B.C.zip` per satellite,
   attached to the release. Optionally check the minified build first:
   `HUB_OUT=<PACK_OUT>/lens-hub-vX.Y.Z E2E_TMP=… node test/e2e/run.mjs`.
- Ship a zip, never a `.crx` (Chrome on Windows blocks .crx from outside the Web Store). Never commit the zip.
- Production has no source maps at all (no `.map` file, no `sourceMappingURL`); the pack fails if one appears.
  Source / readable code is only for local development: `dist/` stays unminified.

## Before a commit

1. `npm test` (unit) locally. The full E2E runs in CI (`.github/workflows/ci.yml`, on every PR and push to master,
   both the split build and the full build); a PR merges only when CI is green. Locally run only the suites you
   touched: `E2E_TMP=<folder with room> node test/e2e/run.mjs <suite…>` (E2E loads `dist/` and every built
   `dist-sat-<bundle>/`, so `npm run build` first; full build: `npm run build:full && HUB_OUT=dist-full node test/e2e/run.mjs <id>`).
   Builds: `npm run build` = hub (`dist/`) + each satellite bundle (`dist-sat-<bundle>/`); `npm run build:full` = all-in-one hub
   (`dist-full/`). Flags of `scripts/build.mjs` (`--embed=`, `--sats=`, `--out=`) win over `HUB_EMBED` / `HUB_SATS` /
   `HUB_OUT` and work in npm scripts on Windows.
   The app: `npm run build:app` (`dist-app/www/`) then `npm run test:app` (smoke test in Chromium) when you touch
   `packages/app`, `scripts/build-app.mjs` or the `--app` part of `scripts/build.mjs`; the APK / iOS builds come from
   CI (`.github/workflows/app.yml`), not from this machine.
2. `npm run bump -- <level>`.
3. Commit; then `npm run build` again so `dist/` carries the new version.

## Never

- Commit secrets: Mazii header / tokens, SilverBullet token, API keys, cookies. Secrets live only in
  `chrome.storage.local` (`s:<id>`) and are never synced.
- Load remote code: MV3 forbids it — libraries are bundled; only data may be fetched.
