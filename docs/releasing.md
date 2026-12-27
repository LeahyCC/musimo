# Releasing

How to tag a release and publish the image. What is still unmeasured is in [measurements](measurements.md#open-gates).

```
merge release PR ──> tag v<version> ──> release workflow
                                         ├─ build amd64
                                         ├─ build arm64
                                         └─ push ghcr.io/leahycc/musimo:<version>
                                                 and :latest
                                                          │
                                                          v
                                               verify on a clean machine
```

## Tag and publish

`<version>` is `VERSION` in `backend/version.py`. Merge the release PR and check main passes first.

```sh
git tag -a v<version> -m "Release <version>"
git push origin v<version>

# Notes are that version's section of CHANGELOG.md, saved to a file first
gh release create v<version> --title "Musimo <version>" --notes-file release-notes-<version>.md --verify-tag
```

Pushing the tag runs [the release workflow](../.github/workflows/release.yml). It stops if the tag does not match `VERSION`. A tag with a dash, such as `v0.6.0-rc1`, skips `:latest`. An upload that ghcr.io refuses is tried six times over about 13 minutes before the build fails. Record the digest it prints. The package must be set to public once, on its GitHub package settings page.

On a clean machine:

1. Follow the README install (the ready-made image, no clone).
2. Check the health endpoint answers.
3. Run a catalog search.
4. Scan a test library.
5. Check Diagnostics shows every component ready.
6. Watch for reported regressions in the first 48 hours.

## Locks

Dependency update PRs need review. A Python change must update `requirements.lock` as well as `uv.lock`, and the worker has its own pair (`worker/uv.lock`, `worker/requirements.lock`). Run `scripts/relock.sh` to export them all. There is no automatic merge or release.

The September 2026 release checklist is in [release audit](history/release-audit-2026-09.md). The GitHub workflows run only by hand; see [GitHub checks](testing.md#github-checks).
