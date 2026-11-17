# AGENTS.md — rules for coding agents working on Lens Hub

Project overview and usage: [README.md](README.md). Module contract: [docs/MODULES.md](docs/MODULES.md).
Storage / sync: [docs/SYNC.md](docs/SYNC.md).

## Version — bump on every commit

Every commit raises the extension version, in the same commit:

```bash
npm run bump -- patch     # or minor / major / X.Y.Z
```

`scripts/bump.mjs` writes the same version to `manifest.json`, `package.json` and `package-lock.json`;
never edit one of them by hand.

| Level | When |
|---|---|
| `minor` | a new feature, module, setting or visible behaviour (`feat`) |
| `patch` | a fix, refactor, performance, docs, tests, tooling, chore |
| `major` | only when the user asks (e.g. a first public release, or a data format that needs a migration) |

- One commit = one bump, even when it mixes changes: take the highest level that applies.
- Several commits pushed together: each one has its own bump.
- Chrome accepts 1–4 dot-separated integers only: no `-beta`, no build suffix.
- Put the new version at the end of the commit subject, e.g. `annotate: excluded pages (v0.5.0)`.
- GitHub release only when the user asks; notes in Vietnamese, grouped like the settings menu
  (Tra từ · Trên trang · Học · Dữ liệu · Chung).

## Release

1. Tests pass on the commit to release (unit + E2E).
2. `gh release create vX.Y.Z --target <full sha> --title … --notes-file …` (`--target` needs the full SHA).
3. `PACK_OUT=<folder with room> npm run pack -- --upload`: minified build (`HUB_MINIFY=1`) + `lens-hub-vX.Y.Z.zip`,
   attached to the release. Optionally check the minified build first:
   `HUB_OUT=<PACK_OUT>/lens-hub-vX.Y.Z E2E_TMP=… node test/e2e/run.mjs`.
- Ship a zip, never a `.crx` (Chrome on Windows blocks .crx from outside the Web Store). Never commit the zip.
- Production has no source maps at all (no `.map` file, no `sourceMappingURL`); the pack fails if one appears.
  Source / readable code is only for local development: `dist/` stays unminified.

## Before a commit

1. `npm test` (unit) and `E2E_TMP=<folder with room> node test/e2e/run.mjs` (E2E loads `dist/`, so `npm run build` first).
2. `npm run bump -- <level>`.
3. Commit; then `npm run build` again so `dist/` carries the new version.

## Never

- Commit secrets: Mazii header / tokens, SilverBullet token, API keys, cookies. Secrets live only in
  `chrome.storage.local` (`s:<id>`) and are never synced.
- Load remote code: MV3 forbids it — libraries are bundled; only data may be fetched.
