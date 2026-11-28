# Release checklist

This separates files present in the repository from GitHub settings, legal review and runtime evidence. Do not mark an item complete because its documentation exists.

## Repository preparation

- [x] MIT source licence and copyright notice. (Initial commit, [LICENSE](../LICENSE))
- [x] README and docs covering installation, limits, storage, updates and development. ([README.md](../README.md), [install](install.md), [guide](guide.md), [development](development.md))
- [x] Contribution guide, issue/PR templates, code ownership and conduct policy. ([CONTRIBUTING.md](../CONTRIBUTING.md), [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md))
- [x] Security contact, privacy notice and responsible-use terms. ([SECURITY.md](../SECURITY.md), [PRIVACY.md](../PRIVACY.md), [TERMS.md](../TERMS.md))
- [x] Dependency update configuration and CI checks. ([.github/dependabot.yml](../.github/dependabot.yml), [.github/workflows/](../.github/workflows/))
- [ ] Review all proposed public files and Git history for secrets, private paths, personal data and unlicensed assets. Evidence files need review too. Run `git log --all --format=%B | grep -iE '(password|secret|key|token|auth|credential)'` and manually inspect evidence files for sensitive data before publishing.
- [ ] Confirm maintainer contact addresses and moderation/security arrangements before inviting public reports. Verify contact address accepts mail and moderation procedures are documented.
- [x] Enable private vulnerability reporting on GitHub and verify the reporting route. (Verified through the repository API, reports go through the repository Security page)
- [x] Enable Dependabot security updates and require SHA-pinned Actions. (Secret scanning and push protection enabled, Actions pinned to commit SHAs)
- [x] Protect main with pull requests, passing CI and CodeQL checks, resolved conversations, a security finding gate, and no force pushes, deletion or bypass actors. Verified through the repository ruleset API on 6 September 2026. Restored 10 September 2026: the `pull_request` workflow triggers return main to requiring `CI required` and the three CodeQL jobs. The maintainer will configure the required status checks through the repository ruleset after this PR merges.
- [x] Restrict release permissions when release publishing is configured. ([release.yml](../.github/workflows/release.yml) runs on version tags only, with `contents: read`, and `packages: write` only on its two jobs)
- [ ] Review repository description/topics, visibility and Discussions/Issues settings deliberately. This task does not change repository visibility or publish a release.

## Legal and distribution review

- [ ] Review TERMS.md for the actual operator, jurisdictions and any hosted/commercial offering. It is a source-project notice, not a universal liability shield or proof of contractual acceptance.
- [ ] Keep the standard MIT licence unchanged; do not add use restrictions while claiming the source remains MIT.
- [ ] Inventory the exact image, including OS packages, Python/npm transitive dependencies, copied binaries and helper images. Generate and attach an SBOM using the chosen release tooling.
- [ ] Check licence compatibility, notices and corresponding-source obligations for those artifacts. Inspect FFmpeg's actual build flags and package copyright files.
- [ ] Provide required licence texts and corresponding source with the release where applicable. A general list of upstream links is not a complete compliance package.
- [ ] Record the provenance and permitted use of test recordings, screenshots and other bundled media.

## Build and runtime evidence

- [x] Run lint, format, strict typing, backend tests and frontend build on the final revision. (10 September 2026, release/0.4.0: 57 backend tests pass, ruff check/format pass, mypy passes, frontend build passes, npm audit passes. Browser checks: PR #44 run showed 59 passed and 1 skipped on Chromium, 38 on mobile project, 74%+ backend coverage)
- [ ] Build from a clean clone using committed locks and check the image on supported platforms. Historical arm64 emulated build from 7 September 2026 passed 41 tests in [evidence/arm64-emulated.json](evidence/arm64-emulated.json). Fresh clone build on Windows amd64 and linux/amd64 not performed today.
- [ ] Run install, persistence/restart, scan, event replay and proxy checks against isolated test data. CI is paused. Either run `uv run python scripts/smoke.py --url http://127.0.0.1:18810 --restart --compose-file compose.ci.yaml --project-name musimo-ci-release` now or leave unticked.
- [x] Verify a permitted track downloads, matches correctly, receives tags/artwork/lyrics where available, and appears in the library. (U.S. Navy Band public domain fixture, see [evidence/phase3-public-domain.json](evidence/phase3-public-domain.json))
- [x] Verify album missing-only batches, repeated clicks, partial failures and batch controls. (Covered by browser specs e2e/download-options.spec.ts and e2e/cards.spec.ts)
- [ ] Exercise pause/resume/cancel/retry, source failure, low disk space, mount loss and restart recovery. Pause/resume/cancel/retry and restart recovery verified in [measurements.md](measurements.md#reliability-and-indexing-7-september-2026). Low disk space and mount loss not exercised.
- [x] Visually check desktop/mobile search, player, queue and Settings, including keyboard operation and error states. (PR #43 walked every screen at desktop and 390px mobile width, fixed 13 layout and wording issues)
- [ ] Record cold/warm search, accuracy, throughput, large-library scan and idle CPU measurements. Cold/warm search and sustained idle resources recorded in [measurements.md](measurements.md) but miss targets. Match accuracy corpus exists (100 cases) but independent labels pending. Permitted-music throughput not measured. Representative mixed-format 50k library not tested (synthetic 50k scan passes). Cannot tick while measurements remain incomplete.
- [ ] Test backup restoration and upgrade compatibility, not just backup creation.

## Tag and publish

After merging the release PR and verifying the final checks on main:

```sh
git tag -a v0.5.0 -m "Release 0.5.0"
git push origin v0.5.0

# Notes are that version's section of CHANGELOG.md, saved to a file first
gh release create v0.5.0 --title "Musimo 0.5.0" --notes-file release-notes-0.5.0.md --verify-tag
```

Pushing the tag runs [the release workflow](../.github/workflows/release.yml). It builds the image for amd64 and arm64 and pushes `ghcr.io/leahycc/musimo:<version>` and `:latest` (a tag with a dash, such as `v0.6.0-rc1`, skips `:latest`). It stops if the tag does not match `VERSION` in `backend/version.py`. Record the digest it prints. The package must be set to public once, on its GitHub package settings page.

On a clean machine, verify:

- Follow the README installation instructions (the ready-made image, no clone)
- Check health endpoint responds
- Run a catalog search
- Scan a test library
- Verify diagnostics shows all components ready
- Monitor for reported regressions in the first 48 hours

## Publish checklist

- [ ] Align version fields and image tags with the reviewed revision. Document schema changes and upgrade/rollback requirements.
- [ ] Write release notes with actual behavior and known limitations. Link test evidence and distinguish local checks from CI.
- [ ] Publish source/tag and any reviewed container artifacts only after the above checks. Restrict publishing credentials and use reproducible build inputs; record digests.
- [ ] Verify the published installation instructions on a clean machine, and monitor reported regressions.

Dependency update PRs require review. Python changes must regenerate `requirements.lock` as well as `uv.lock`; helper/plugin versions must remain compatible. The audio worker has its own pair, `worker/uv.lock` and `worker/requirements.lock`, exported the same way with `--project worker`. There is no automatic merge or release policy.
