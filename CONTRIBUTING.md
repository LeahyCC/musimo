# Contributing

Bug reports, accessibility fixes, matching fixtures, doc corrections, measurements and recovery tests are all welcome.

```
issue or proposal --> branch --> change + test + docs --> scripts/check.sh full --> pull request
```

## Before you start

Search existing issues and pull requests. Small fixes can go straight to a pull request. For a new provider, a dependency, a database change or a big screen redesign, open a proposal first: describe the user problem and the whole flow. Screen and layout work keeps the desktop and phone contract in [UI verification](docs/ui-verification.md).

Docs can describe plans. Check the code before you treat a feature as built.

Never submit credentials, recordings you have no right to share, private library indexes or unredacted diagnostics.

## Set up and check

Fork, clone your fork and make a focused branch such as `fix/preview-volume`. Setup, the dev server and the checks are in [Developing Musimo](docs/development.md). Use the isolated test music folder, never irreplaceable files.

GitHub Actions runs the checks on every pull request. A first pull request from a fork waits for a maintainer to approve the run. The same checks run on your machine, which is faster: `npm ci --prefix frontend` installs git hooks: `scripts/check.sh fast` before each commit and `scripts/check.sh full` before each push. Run the full set by hand with:

```sh
scripts/check.sh full
```

For UI changes, also run the browser suite in [Testing and CI](docs/testing.md). Walk the whole journey on desktop and a narrow screen: action, feedback, leaving and coming back, failure and retry, and refresh where state should stay. A passing build does not prove browser behaviour.

## Code conventions

- Reuse existing services and dependencies before adding new ones.
- Keep domain decisions in services. Pure helpers do generic formatting and transforms.
- Use strict types. Use `unknown` and validate untrusted data. No TypeScript `any`.
- Validate API input, provider responses, output paths and credentials at the boundary.
- Comment the why of non-obvious decisions. No comments that repeat the code.
- Keep search fast. Respect shared provider budgets and avoid file reads per result.
- Keep queue state, idempotency and file safety through retries, reloads and restarts.
- Make loading, empty, error and retry states work with keyboard and touch.
- Name a number or string, or explain it where it is used. No nested ternaries. Pass booleans by keyword. Take durations from `frontend/src/lib/time.ts`.
- Format with Prettier and Ruff. No unrelated formatting changes.

## Tests and docs

- Add a focused regression test for changed logic. A pure TypeScript helper gets a Vitest test beside it (`name.test.ts`). Browser behaviour goes in the Playwright suite.
- Provider tests use mock transports or recordings you may use. Note the source and licence of new fixtures. Unit tests never download songs.
- Update the docs in the same pull request. Dependency changes include lockfiles (`scripts/relock.sh`). Database changes include migration and compatibility notes. Performance claims include method, machine and results.

## Pull requests

One problem per pull request where you can. Say what was wrong, what happens now and which checks you ran. Add screenshots for visible changes, using invented or permitted data with local paths hidden. Name what is still missing rather than calling a partial feature finished.

Maintainers may ask for a smaller scope, tests or docs before merging. A proposal does not promise acceptance, and there is no set review time.

## Rights and conduct

By contributing you confirm you have the right to, and that your work ships under the MIT licence. You keep your copyright and there is no CLA. Mark anything under another licence. Code rights give none to music, artwork or lyrics: see [Terms](TERMS.md). Follow the [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities through [Security](SECURITY.md), not a public issue.
