# AGENTS.md

Instructions for coding agents (Claude Code, Codex and others) working in this
repository. People: start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Rules

- [CONTRIBUTING.md](CONTRIBUTING.md) applies to agent-made changes too. In
  particular: run `npm run check` and the end-to-end specs for the area you
  touched before you say a change is done, and report which commands you ran
  and what they printed. Don't describe a change as tested when it wasn't.
- New user-visible behaviour gets an end-to-end test in `apps/desktop/e2e/`.
- If an existing spec fails because of your change, find out whether the
  behaviour it checks was meant to change. If it was, update the spec and say
  so; if it wasn't, fix the code. Never weaken a spec just to get a green run.
- Don't change a default or an established behaviour without saying so
  explicitly in the pull request.
- One change per branch, branched from `main`. Don't stack branches.
- When `AFTERFRAME_E2E_REMOTE_FIRST=1` is set, someone is working at this
  computer: start specs with `npm run e2e:remote`, not Playwright. It uses
  another machine, and this one when none is free, which is fine: don't avoid
  it with `--on ours`, which is for what fails on that machine only. Don't open
  the app here to check something a spec or its screenshots can show.
- Localize UI strings. See `apps/desktop/src/i18n/locales.test.js`.

## Map

| Path | What |
| --- | --- |
| `apps/desktop/src/` | React renderer |
| `apps/desktop/electron/` | Electron main process, IPC, the MCP server |
| `apps/desktop/e2e/` | Playwright end-to-end specs, run against `dist/` |
| `apps/desktop/native/` | Swift helpers (built, not committed) |
| `services/sidecar/` | Python sidecar: catalog, metadata, jobs |
| `tests/` | Python unit tests |
| `docs/` | Design docs and plans; `docs/developer-setup.md` is the reference |
| `docs/review/` | Code reviews, one file per review: `YYYY-MM-DD-topic.md` |

## Commands

```bash
npm run check                    # lint + unit tests + build (repository root)
npm test                         # unit tests only
cd apps/desktop && npm run build && npx playwright test e2e/<spec>.spec.js
cd apps/desktop && npm run e2e:remote -- [mac|windows|both] <spec>   # on another machine if one is free
npm run test:e2e                 # the whole e2e suite, one worker (~30 min)
cd apps/desktop && npm run build && npx playwright test --workers=3   # the same in ~9 min
```

`launchApp` checks the built renderer in `apps/desktop/dist/`. Each spec
gets a separate Electron app, user-data directory and MCP port. Clipboard
specs run one at a time in their own project (`playwright.config.js`).

## Gotchas

- See "Easy to break" in [CONTRIBUTING.md](CONTRIBUTING.md): catalog schema,
  committed fixtures, the lightbox's CSS layout, hover-only controls, dev
  restarts, native helpers.
- The real catalog belongs to the user. Don't point a dev run or a script at
  a catalog outside the repository unless asked to.
