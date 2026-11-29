# Musimo documentation

Start at the top and stop when you have what you need.

```
Get started  ->  Use it  ->  Work on it  ->  Live plans  ->  Decisions  ->  History
 (install)      (screens)    (code, tests)   (what is left)  (why)         (old records)
```

## Get started

- [Install and run](install.md): what it needs, your music folders, settings, backups and updates.
- [Set up with an assistant](setup-handoff.md): a prompt for an LLM that can use your computer.
- [Run directly on Windows](windows.md): without Docker.
- [Behind a reverse proxy](reverse-proxy.md): keep live updates working.
- [Troubleshooting](troubleshooting.md): when something does not work, including YouTube.

## Use it

- [Using Musimo](guide.md): a short tour of every screen.
- [Settings](settings.md): every setting on Server and Yours.
- [Search](search.md): finding songs, pasted links and artist downloads.
- [Downloads](downloads.md): the queue, every error and its fix.
- [Download sources](download-sources.md): source order, Deezer, podcasts, mixes and the indie sites.
- [Library player](player.md): playback, playlists, likes and the Navidrome importer.
- [Music bot](music-bot.md): ask for music in words, undo, and the pet.
- [Now Playing](now-playing-popout.md) and [the visualizer](visualizer.md).
- [Genre tag mapping](genre-mapping.md): the broad genres the music bot understands.

## Work on it

- [Developing Musimo](development.md): local setup and checks.
- [Architecture](architecture.md): how the parts fit, routes and storage.
- [Music bot API](music-bot-api.md): the contract between the player and the bot.
- [Song characteristics](audio-profile-spec.md): the audio profile contract the worker implements.
- [Testing and CI](testing.md), [UI verification](ui-verification.md) and [measurements](measurements.md).
- [Release checklist](releasing.md).
- [Tailwind styling](tailwind-migration.md): colour tokens and what stays handwritten CSS.
- [Music match review](match-review.md): how to run the match benchmark before a release.
- Evals: [interpreter](../evals/interpreter/README.md), [actions](../evals/actions/README.md) and [audio](../evals/audio/README.md).
- [The musimo.app website](../site/README.md).
- [Contributing](../CONTRIBUTING.md), [Security](../SECURITY.md) and [Governance](../GOVERNANCE.md).

## Live plans

- [Roadmap](roadmap.md): the one list of what is left.
- [V2 gates](v2-gates.md): the pass marks for the music bot.
- [V2 identity](v2-identity.md): the planned song identity redesign.
- [Closing the Navidrome gaps](navidrome-gap-plan.md).
- [Music bot and audio indexing](ai-music-plan.md).

## Decisions

- [Music bot](decisions/music-bot.md): the player owns playback, the bot only proposes.
- [Audio analysis](decisions/audio-analysis.md): what was measured and what shipped.
- [Why not Navidrome](decisions/why-not-navidrome.md): why Musimo keeps its own player.
- [UI layout](decisions/ui-layout.md): the layout rules that still bind.
- [Analyser bake-off](analyzer-bakeoff.md): which audio analysers won and why.

## History

Finished plans, reviews, trials and logs live in [history/](history/), plus the [original brief](brief.md). Read them for the why; the pages above say what is true now.

## Legal

[Terms and responsible use](../TERMS.md), [Privacy](../PRIVACY.md), [Licence](../LICENSE) and [third-party notices](../THIRD_PARTY_NOTICES.md).
