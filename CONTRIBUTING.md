# Contributing to AfterFrame

Thanks for helping. Setting up the repository, the architecture and the test
tooling are in [docs/developer-setup.md](docs/developer-setup.md); this page is
what a pull request needs before it can be merged.

## Before you open a pull request

1. **One change per pull request, branched from `main`.** Don't branch from
   another open pull request; if yours needs it, wait until it lands.
2. **Run the checks locally.**
   - `npm run check` at the repository root: lint, unit tests and the build.
   - The end-to-end specs for the area you touched. They launch the built
     app, so build first:

     ```bash
     cd apps/desktop
     npm run build
     npx playwright test e2e/22-lightbox-zoom.spec.js e2e/84-lightbox-details.spec.js
     ```

     To find them, search the specs for the component, test id or label you
     changed (`grep -l "lightbox" apps/desktop/e2e/*.spec.js`). The whole
     suite is `npm run test:e2e` (about half an hour on macOS).
   - CI runs everything on macOS (`electron-e2e`) and Windows (`windows-e2e`).
     A pull request with a red `electron-e2e` is not merged. A pull request
     that leaves the app alone (documents, the site) runs neither, and a new
     push cancels the run of the one before it
     ([developer setup](docs/developer-setup.md)).
3. **New behaviour comes with an end-to-end test.** Add tests to the spec of
   that feature, or a new `apps/desktop/e2e/NN-name.spec.js` with the next free
   number. Test what a user does and sees (clicks, keys, the pointer, what is
   on screen), not internal state. The comment at the top of a spec says what
   the feature is meant to do; write one for a new spec.
4. **Say when you change a default or an existing behaviour.** Existing specs
   record decisions that were made on purpose. If your change makes one fail
   because the behaviour is meant to change, update the spec, keep its intent
   where it still applies, and explain the change in the pull request. Don't
   delete assertions just to make CI pass.
5. **Localize UI strings.** [Locale tests](apps/desktop/src/i18n/locales.test.js)
   check English and Chinese keys and Chinese copy across the app.
6. **Show visible changes.** Add a screenshot or a short recording for UI
   changes, in the dark and light themes if colours or glass are involved.

## The pull request description

- What changes, from the user's point of view.
- What changes for existing users: defaults, layouts, shortcuts, anything
  they would notice after updating.
- The checks you ran, as commands, and their results. "Tests were not run"
  means the pull request is not ready yet.

## Commit messages

Describe what the user gets in plain words. CI checks the PR title
(`fix(import): resume after reconnecting`, `docs: explain setup`).

## Easy to break

- **Catalog upgrades.** [VersionedUpgradeTest](tests/test_schema_migrations.py)
  checks the [migration chain and upgrade cases](docs/developer-setup.md#catalog-schema-changes).
- **Saved edits.** Every save stores its edit document in the user's catalog
  (`apps/desktop/shared/editRecipe.mjs`), and the ones stored before must still
  open. A change to the document's fields needs a new version and a step in
  `migrateDoc` (`apps/desktop/shared/editDocument.mjs`).
- **E2E fixtures.** Extend a private copy with `prepareCatalog`
  ([fixture guide](docs/developer-setup.md#e2e-fixtures-what-rebuilds-where)).
  CI asks for the `fixture-update` label when more than five fixture paths
  change. Review the diff before applying it.
- **The lightbox's layout** comes from `apps/desktop/src/index.css` selectors
  on the root's direct children (header, zoom row, filmstrip, stage). Changing
  those children's classes or nesting moves things around.
- **Controls that appear on hover** take no clicks while hidden, and
  Playwright checks what is under the point before it moves the mouse. In a
  spec, move the pointer onto such a control before clicking it.
- **Browsing comes first.** The grid and the Inspector are answered by a
  resident sidecar process that runs one command at a time, so one slow
  command makes every click wait. A new sidecar command that can touch a
  network drive without a short time budget, read files in bulk or call a
  remote service goes in `BACKGROUND_COMMANDS`
  (`apps/desktop/electron/sidecar/lanes.js`), which runs it in a second
  process; anything longer than a command belongs in a job.
- **A canvas that is kept** goes blank, also in memory, whenever the graphics
  process restarts (a display driver reset). Whatever keeps one lets go of it
  on `onGraphicsBack`, whatever shows one draws it again by `useGraphicsBack`,
  and a file is only written after `throwIfLost`
  (`apps/desktop/src/graphicsLoss.js`, checked by `e2e/248-gpu-lost.spec.js`).
- **Dev restarts.** `npm run dev` hot-reloads the renderer only. Changes in
  `apps/desktop/electron/` (main process) or `services/sidecar/` need the dev
  app restarted.
- **Native helpers.** On macOS, `npm run check` verifies the local binaries.
  Rebuild with `npm run build:native --prefix apps/desktop`. Keep binaries,
  Core ML models and ExifTool out of Git.
