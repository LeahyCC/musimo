# Third-party software and content

The [MIT licence](LICENSE) covers Musimo's original source. It does not relicense the entire container, dependencies, catalog data, artwork, lyrics or downloaded audio.

## Software inventory

The exact dependency versions are recorded in `uv.lock`, `requirements.lock`, `frontend/package-lock.json` and `Dockerfile`. The visualizer is butterchurn with the four preset packs of butterchurn-presets (base, extra, image with its pictures, and MilkDrop 1), both packages MIT; the presets are MilkDrop community presets whose authors are named in each preset's full name, shown when hovering the preset picker. The container also installs Debian packages and copies a Deno binary. The optional helper image is specified in `compose.yaml`.

Major components include React, TanStack Query/Router/Virtual, Vite, TypeScript, Zod, Lucide, Tailwind CSS, butterchurn, FastAPI, uvicorn, httpx, SQLite, Mutagen, watchdog, yt-dlp, the bgutil provider/plugin, NumPy (BSD-3-Clause, used to score song characteristics), FFmpeg, Chromaprint, Deno, Python and the base operating system. This list is an orientation, not a complete dependency licence audit or SBOM.

## Audio worker image

The optional analysis worker (`worker/`) is separate from the web image, with its own lock, `worker/uv.lock` and `worker/requirements.lock`. The Compose profiles `analysis` and `analysis-gpu` both build `worker/beat.Dockerfile` for the `tempo-beat-v1` recipe: Beat This! and torch (see Song analysis licences below), with the `final0` checkpoint downloaded at image build, not committed. `worker/Dockerfile` installs librosa (ISC) for the `tempo-energy-v1` recipe, and with it librosa's dependencies as pinned there, among them NumPy, SciPy, scikit-learn, joblib and soundfile (BSD-3-Clause), numba and llvmlite (BSD-2-Clause), audioread (MIT) and python-soxr (LGPL-2.1-or-later, used as a shared library). It also installs Debian's FFmpeg package, to which the FFmpeg licence note under Software inventory applies. That image downloads no model weights. AudioMuse-AI (AGPL-3.0) is the source of the behaviour described in [song characteristics](docs/audio-profile-spec.md); none of its code, exports or weights is included.

Keep upstream copyright and licence files when redistributing packages. Python distributions contain their metadata/licence files; npm packages contain their own licence metadata; Debian packages generally place copyright information under `/usr/share/doc/<package>/copyright`. Inspect the exact build you ship, including transitive dependencies and executables.

FFmpeg's applicable licence depends on its build configuration. The project's [licensing page](https://ffmpeg.org/legal.html) explains the LGPL/GPL distinction. Do not label a bundled FFmpeg build MIT or assume every build has identical obligations. Publishing an image or binary can require corresponding source and notices beyond linking to upstream projects.

Before publishing binary/container releases, complete the dependency and source-distribution steps in [Releasing](docs/releasing.md). A source repository and a redistributed container are different distribution artifacts.

## Song analysis licences

What each piece of [song characteristics](docs/audio-profile-spec.md) is licensed under, and whether Musimo uses it.

| Piece                                                                     | Terms                                                     | Use here                                                                                           |
| ------------------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| AudioMuse-AI, its ONNX exports, and its distilled CLAP (DCLAP) repository | AGPL-3.0                                                  | Behaviour only. The DCLAP student weights and training code stay out.                              |
| Essentia, and the MTG Essentia models AudioMuse replaced in v0.9.0        | Essentia is AGPL. Those models are CC BY-NC-SA 4.0.       | Out.                                                                                               |
| Original MusiCNN, as described in the AudioMuse v0.9.0 release note       | The note calls the model ISC.                             | Not a Musimo dependency. Any later use has to confirm the weight file's own licence before a scan. |
| `laion/clap-htsat-unfused` at `8fa0f1c`                                   | Apache-2.0                                                | Candidate for the embedding listen. Not selected.                                                  |
| librosa, for `tempo-energy-v1`                                            | ISC                                                       | The first scalar recipe.                                                                           |
| Beat This! 1.1.0 code and the `final0` checkpoint                         | MIT (the README warns some training audio is copyrighted) | `tempo-beat-v1`. The checkpoint is downloaded at image build, not committed.                       |
| torch, torchaudio, einops, rotary-embedding-torch                         | BSD, BSD, MIT, MIT                                        | `tempo-beat-v1` worker images.                                                                     |
| soxr (Beat This! resampler)                                               | LGPL-2.1-or-later                                         | `tempo-beat-v1` worker images, as an unmodified shared library.                                    |
| NVIDIA CUDA libraries in the torch cu128 wheels                           | NVIDIA's redistributable licence                          | The GPU worker image only. Built by the operator, not published.                                   |

## Fonts

The Classic layout uses Inter, Copyright 2016 The Inter Project Authors. The Listening room layout uses Geist and Geist Mono, Copyright 2024 The Geist Project Authors. All three are licensed under the SIL Open Font License 1.1 and installed from the `@fontsource-variable/inter`, `@fontsource-variable/geist` and `@fontsource-variable/geist-mono` npm packages, which carry the licence text. They are served from the app itself, not from a font service.

## Website

The musimo.app site in `site/` serves its own copies of Geist and Geist Mono (Latin and Latin Extended variable woff2 files from the same `@fontsource-variable` packages), Copyright 2024 The Geist Project Authors, licensed under the SIL Open Font License 1.1. Its icons are inline SVG paths from Lucide, taken from the `lucide-react` npm package, Copyright (c) 2026 Lucide Icons and Contributors, licensed under the ISC licence. Some of those icons derive from Feather, under the MIT licence; the package's `LICENSE` file names them and carries both notices. The site loads nothing from a font service or CDN.

## Windows 95 theme

The Windows 95 themes use the W95FA typeface by Alina Sava, licensed under the SIL Open Font License 1.1 and installed from the `@fontsource/win95fa` npm package, which carries the licence text. The bevel recipes in `frontend/src/theme/win95.css` follow [98.css](https://github.com/jdan/98.css), Copyright (c) 2020 Jordan Scales, MIT licence. Windows and Windows 95 are trademarks of Microsoft; the themes are an homage and imply no affiliation or endorsement.

## Providers and media

Deezer, YouTube, Apple/iTunes, MusicBrainz, LRCLIB and the library names identify integrations or external services. They do not imply affiliation or endorsement. Their APIs, data, trademarks and media have their own terms and rights.

Fixtures and screenshots contributed to the repository must be generated or used with permission, with provenance recorded where needed. Do not include an audio recording simply because its title appears in a test. See [Terms](TERMS.md) for responsible use.
