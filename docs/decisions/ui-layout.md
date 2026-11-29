# UI layout

The rules from the October 2026 UI refactor that still bind new screen work. The refactor gave the app two layouts. Its build plan is in [history](../history/ui-refactor-plan.md).

```
Classic                                 Listening room
+--------+------------------------+     +----+------------------+--------+
|sidebar | top bar: search  ⌘K    |     |rail| page header  ⌘K  | player |
|        +------------------------+     |    +------------------+ dock   |
|        |        page            |     |    |      page        |        |
|        +------------------------+     |    |                  |        |
|        | footer player          |     |    |                  |        |
+--------+------------------------+     +----+------------------+--------+
Inter                                    Geist + Geist Mono
```

## Decisions

1. **One app, two layouts.** Every screen and control exists in both. The choice is `musimo.layout` in localStorage, `classic` or `room`, default `classic`, read and written through `lib/stored-value.ts` so tabs stay in sync (`frontend/src/lib/layout.ts`). Switching keeps the current route. The command palette has "Switch layout".
2. **Home sections.** `musimo.home-sections` in localStorage, a map of section key to boolean; missing means shown. Keys: `continue`, `stats`, `jump`, `fresh`, `mostPlayed`, `octive`.
3. **Colours are tokens.** No raw colour outside `@theme`. A new colour maps to a token in [the token table](../tailwind-migration.md#token-system), or a new role token is added to every built-in theme and `theme/tokens.ts`.
4. **Fonts are self-hosted** from `@fontsource-variable` (Inter, Geist, Geist Mono). No Google Fonts: the CSP and the privacy policy both rule it out. The shell sets `data-layout` on `<html>`, and `--font-sans` and `--font-mono` switch on it.
5. **Icons** are `lucide-react`.
6. **Routes.** `/` is the Home dashboard. Search is `/search` only. `/library` redirects to the last library view of the session (Artists by default). Every other route kept its path.
7. **No fake data.** Use what the API serves. If an element needs data the API lacks, add a small endpoint only when the store already has the data. Otherwise leave the element out and say so in the PR.
8. **Keep what works.** The pet, popout, sleep timer, crossfade, gapless, waveform seek, shortcuts, theme editor, draft guards and save bar stay in both layouts. A control with no spot in a design still gets one, named in the PR.
9. **Settled gaps.** The Listening room phone tab bar has a fifth tab, Queue, for Downloads. Its Now Playing has the same Auto / Hold visualizer control as Classic. Settings › Sources lists what the server reports, not a fixed list.
10. **Toasts** replace error lines inside the player (queue save failed, playback errors). Download failures stay on the Downloads page as banners and grouped sections.
11. **The [layout contract](../tailwind-migration.md#layout-contract-that-must-survive) holds:** 44 px touch targets and 16 px text inputs on coarse pointers, axe clean on every route, keyboard reachable, `aria-current` on nav.
12. **Test locators.** [Testing](../testing.md) lists the class locators the e2e suite uses. Keep them, or update the spec in the same change.
