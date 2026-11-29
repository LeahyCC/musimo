# Tailwind: tokens and layout contract

Every screen is Tailwind 4 utilities and every color is a theme token. The migration is done (shipped in 0.5.0). How to style a new screen is in [Styling in architecture](architecture.md#styling). This page holds the token table, the layout contract a change must keep, and the CSS that stays handwritten.

```
@theme block in style.css ──► --color-* properties ──► utilities (bg-raised, text-muted)
        ▲                            ▲
   the default theme           any other theme writes the same
   (no JavaScript)             properties on <html> and the popout
```

`frontend/src/style.css` is 914 lines today. 25 of its selectors start with a class, all of them leftovers listed under [What stays handwritten CSS](#what-stays-handwritten-css).

## Token system

The tokens are the theme contract. A theme supplies one value for each token and nothing else. So the list has to stay short enough to edit by hand, and complete enough that no screen needs a color outside it. The old sheet had 151 hex values (six near-identical greens for one surface); they were merged onto these roles rather than kept shade by shade.

Rules:

- No raw color outside the `@theme` block: no hex, `rgb()`, `hsl()`, named color or arbitrary color utility (`bg-[#17201b]`). `transparent`, `currentColor` and `inherit` are fine. `src/no-raw-colors.test.ts` fails the build on one.
- A translucent or blended color comes from a token: `bg-accent/20` or `color-mix(in oklab, var(--color-accent) 20%, transparent)`. Shadows, washes and backdrops too.
- Name a token for its role, never for a screen. Add one only when no role can express the color ([how](architecture.md#styling)).
- Tailwind's stock palette is off, so `bg-red-500` does not exist.

Values are the `musimo-dark` default (`@theme` in `style.css`; `frontend/src/theme/tokens.ts` lists them for the editor).

| Token                                                          | Role                                                  | Default                           |
| -------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------- |
| `--color-canvas`                                               | Page background                                       | `#111716`                         |
| `--color-sidebar`                                              | Desktop nav, phone bar                                | `#0e1312`                         |
| `--color-raised`                                               | Cards, player, sheets                                 | `#17201b`                         |
| `--color-sunken`                                               | Inputs, toolbars, filters                             | `#151c19`                         |
| `--color-hover`                                                | Row and card hover                                    | `#1e2a23`                         |
| `--color-active`                                               | Selected nav, selected track wash                     | `#263327`                         |
| `--color-media`                                                | Solid backing behind artwork and the visualizer       | `#020305`                         |
| `--color-on-media`                                             | Text and icons over artwork or the scrim; stays light | `#ffffff`                         |
| `--color-text`                                                 | Primary text                                          | `#e8ece8`                         |
| `--color-muted`                                                | Secondary text                                        | `#93a39b`                         |
| `--color-faint`                                                | Eyebrows, timestamps                                  | `#819088`                         |
| `--color-line`                                                 | Default borders                                       | `#2a3630`                         |
| `--color-line-strong`                                          | Player top edge, stronger rules                       | `#344035`                         |
| `--color-chart-idle`                                           | Chart bars that are not picked out                    | `#3d4b43`                         |
| `--color-wave-bass` / `-mids` / `-highs`                       | Seek bar waveform bands                               | `#ff4d5e` / `#4ade80` / `#4da6ff` |
| `--color-accent`                                               | Brand, focus, owned, primary buttons                  | `#c3e4a2`                         |
| `--color-accent-ink`                                           | Text on accent                                        | `#172014`                         |
| `--color-accent-hot`                                           | Queue dock, live job state                            | `#d9ff73`                         |
| `--color-good` / `--color-good-bg` / `--color-good-line`       | Ready, healthy                                        | `#c3e4a2` / `#283a28` / `#4b6743` |
| `--color-warn` / `--color-warn-bg` / `--color-warn-line`       | Conflict, match warning, offline banner               | `#f8ca76` / `#342e1d` / `#5a4b2a` |
| `--color-danger` / `--color-danger-bg` / `--color-danger-line` | Errors, failed, not ready                             | `#efbaa2` / `#39251f` / `#674343` |
| `--color-owned-bg`                                             | Owned chip                                            | `#2a3a27`                         |
| `--color-partial` / `-bg` / `-line`                            | Part-way or not-yet-tested chip                       | `#e4cc9c` / `#3a3224` / `#4b4b3a` |
| `--color-scrim`                                                | Dialog and sheet backdrops, image washes              | `#000000`                         |
| `--color-shadow`                                               | Drop shadows                                          | `#000000`                         |

The prototype colors of the UI refactor were mapped onto these in [the refactor plan](history/ui-refactor-plan.md#colour-tokens).

Type sizes (`--text-*`), four radii (`sm`, `md`, `lg`, `pill`) and a named z-index scale (`--z-index-*`, used as `z-bar`, `z-dock`) are theme keys too. A theme cannot change them.

## Themes

A theme is data, not a stylesheet: an id, a name, a scheme (`dark` or `light`, which sets `color-scheme`) and one hex value per token.

- `frontend/src/theme/` holds the token list, the built-in registry (`BUILT_IN_THEMES` in `themes.ts`), the zod schema, the contrast helpers and the store.
- `musimo-dark` must equal the `@theme` block; `themes.test.ts` compares them. `contrast.test.ts` holds every built-in to WCAG AA.
- Themes are a personal preference in `localStorage` (keys listed in `theme/store.ts`), not a server setting. Export and import of a JSON file moves one between browsers.
- `frontend/public/theme-boot.js` paints a saved theme before first paint. The CSP allows scripts from `'self'` only, so it is a file, not an inline script. It accepts only `--color-*` names with hex values and a known skin.
- A stored or imported theme goes through the schema: known tokens, six or eight digit hex, a bounded name, at most fifty themes. Values are written with `style.setProperty`, never into a style string.
- **Skins.** A built-in may name a skin, written to `<html data-skin>`. Windows 95 is the only one (`frontend/src/theme/win95.css`). Every rule starts `:root[data-skin='win95']` and sits outside Tailwind's layers. A person's own theme carries no skin.
- The popout copies every live stylesheet (`copyStyles`), but not the custom properties on the opener's `<html>`, so the store writes them to the popout too.

## Layout contract that must survive

These rules were paid for in [UI verification](ui-verification.md) and `e2e/phone.spec.ts`. A change that breaks one is not done.

**Chrome in Classic**

- Desktop: 224 px sidebar (200 px under 1100 px), sticky 60 px top bar, footer player 76 px tall, queue dock above the player, toasts stacked above the dock (the dock publishes `--dock-height`).
- On Now Playing the footer is hidden while a library track shows, so nothing there may assume the player is on screen. Now Playing hands back `main`'s 130 px bottom padding with a negative margin; the two numbers move together.
- The sidebar: Home, Search and Octive; a LIBRARY group (Artists, Albums with its count, Tracks, Playlists); a PLAYLISTS group of Liked and the most recently changed playlists, three in all; then Downloads (active count), Settings and Diagnostics, and a line with live status, version and Support. Now Playing is a row after the playlists (cover thumbnail, no icon), only while a library track is loaded.
- Phone (max 767 px): the sidebar becomes a 64 px bottom bar of exactly five tabs (Home, Search, Library, Octive, Downloads, with a count badge). The floating queue dock and the Now Playing row are not drawn; the mini player's cover is the way in. Home's header carries Settings and Diagnostics. The top bar is the name's initial in a circle (opens the name sheet), the search field and a round Octive button whose words are for screen readers only. That search field is Classic's only search box at every width.
- Phone footer: a one-row mini player docked on the bottom bar, full width, no gap, no rounding, tinted with the cover (`CoverTint`, `tintFor` in `features/now-playing/wash.ts`), a 2 px seek line on its top edge, hidden while idle and on Now Playing. Previous, shuffle, repeat, like, volume and add-to-playlist live on the Now Playing page.
- The playlist picker renders beside the footer, never inside it, so hiding the footer cannot take an open dialog with it.

**Chrome in the Listening room** (`app/shell/room.tsx`, `features/player/player-dock.tsx`; `data-layout="room"` on `html`)

- Wide window: an 8 px gutter around three panes. A 72 px icon rail (Home, Search, Library, Octive, Queue; Settings and Diagnostics at its foot). The page pane with its own 72 px header (page name and a mono line, search, ⌘K), scrolling inside it. The player dock on the right, `clamp(280px, 24vw, 340px)` wide (`--dock-width`). `--sidebar-width` is 88 px and `--topbar-height` 72 px, so Classic's calcs still add up. The Classic footer is `display: none`; the audio elements sit outside it, so they keep playing.
- The dock stands down on Now Playing. A preview has no Now Playing, so it keeps the dock.
- Under 1100 px the dock lies down as a 76 px bar under the page, and the rail runs the full height.
- Phone (max 767 px): no rail, no dock. A sticky 56 px header led by the name's initial. A floating tab bar of five tabs (Home, Search, Library, Octive, Queue): a 64 px pill 12 px in from each side and 8 px above the home indicator, `--nav-height` 72 px. A floating mini player (`section[data-room-mini]`, 58 px, 8 px above the pill); while it shows `--player-height` is 66 px, else 0. Queue is the way to Downloads and carries the active count. The Library's four view tabs share the width, each with its count.
- The page title is the header's. A page keeps one `sr-only` h1, never two visible titles (`PageTitle`, or the page itself for Home, Library, Octive and Downloads).
- Toasts sit bottom right, left of the dock (`--toast-right`), and above the mini player and tab bar on a phone (`--toast-bottom`).

**Both layouts**

- Now Playing on a phone, with a library track, is a screen of its own: no top bar, bottom bar or mini player. `app/shell/phone-stage.ts` decides it, `shell.tsx` sets `data-stage` on `html`, and `style.css` reads `--topbar-height` and `--nav-height` as 0. It opens with a chevron that closes it and "Playing from" the album.
- `--player-height`, `--nav-height` and the `--safe-*` insets keep `main`, the save bar, the queue dock and virtual lists clear of the player, bars, notch and home indicator. `--player-height` is `0px` while the footer is hidden, so a calc needs no special case.

**Touch and text**

- `(pointer: coarse)`: controls at least 44 px; text inputs and selects at 16 px so iOS Safari does not zoom. These rules must keep winning over a control's own size.
- `(hover: none)` and phone width: play overlays and destructive row actions stay visible. Desktop keeps hover-reveal.
- Minimum readable text on a phone is 10 to 12 px. No 9 px captions.

**Lists and overlays**

- Virtual track and job lists size from the room between the bars. Inner scrollers use `overscroll-behavior: contain`.
- Album-card download and the download-options popover sit in the top layer, so a virtual row cannot clip them.
- Artist download on a phone is a bottom sheet. The playlist picker stays a centred dialog so its text field is not trapped under the keyboard.
- `prefers-reduced-motion: reduce` turns off animation and smooth scrolling.

**Focus**

- Focus-visible rings stay 2 px `--accent` with offset. Skip link, stage, track rows and card overlay links have their own rings; keep them.

**Layout variables** stay plain custom properties in `:root`, not Tailwind spacing, because `player.tsx` writes one and several `calc()`s add them up:

```text
--sidebar-width   224px desktop, 200px tablet, 0 phone
--topbar-height   60px
--nav-height      0 desktop, 64px phone
--player-height   76px, measured by the footer's ResizeObserver, 0px while hidden
--dock-height     the queue pill's height plus a gap while it shows, else 0
--progress        seek fill, set on the range input
--safe-top/right/bottom/left   env(safe-area-inset-*, 0px)
```

## Breakpoints

Three named widths, in rem, with the stock `sm` to `2xl` reset (Tailwind sorts by unit before size, so mixing px and rem breaks the order):

| Variant       | Edge                      | Meaning                                      |
| ------------- | ------------------------- | -------------------------------------------- |
| `max-phone:`  | under 48rem (768 px)      | Bottom bar, mini player, one-column settings |
| `max-tablet:` | under 68.75rem (1100 px)  | Narrow sidebar, stacked columns              |
| `wide:`       | 93.75rem (1500 px) and up | Extra main padding                           |

`coarse:`, `fine:` and `no-hover:` are custom variants; `motion-reduce:` is Tailwind's. Handwritten queries read the same edges through `theme(--breakpoint-*)`, so a screen and the `:root` variables switch at the same pixel.

Tailwind's stock `md` is 768 px, one pixel off the phone cut. Do not switch to `md` without rerunning `e2e/phone.spec.ts` at 360 and 390 and a 768 px desktop check. Nothing between 701 and 767 px wants the phone treatment, so there is no `narrow` width.

## What stays handwritten CSS

Only what a utility cannot reach, or must lose to. It sits after the comment in `style.css` that points here, outside every cascade layer, so it wins over any utility. Do not rewrite it as `@apply` piles, and add nothing that is not on this list.

- The focus-visible ring.
- The native color input's swatch (a shadow part).
- `meter` vendor bars.
- The virtual list height (`min(620px, 100dvh - chrome)`, and inside the queue sheet).
- The card primary link's `::after` hit area and focus ring.
- The footer cover link's breathing accent ring.
- The `::backdrop` of the queue sheet and the music bot's phone sheet.
- The footer seek and volume bars' vendor pseudo-elements and `--progress` fill.
- The fullscreen and popout stage (`.stage:fullscreen`, the iOS viewport stand-in, `.popout-root`, `.popout-body`).
- The hidden player's audio elements (`.playback-audio`, never `display: none`, so a locked phone keeps playing).
- The track-change fade layer (`.leaving`).
- The pet's and the chat's keyframes.
- The reduced-motion reset.
- The coarse-pointer 44 px and 16 px rule.

Before that comment sit the Tailwind import, `@theme`, the custom variants, the `:root` layout variables (and their Listening room, phone stage and on-screen keyboard overrides) and the bare-element resets in `@layer base`, where any utility on the element wins.

## Testing rules for every styling PR

1. Run the suite that owns the screen. A production `vite build` does not prove layout.
2. Desktop 1280×800 and phone 390×844, plus 360×780 when chrome or tabs change. `e2e/phone.spec.ts` is the gate for the bottom bar, mini player, save bar, download count, 44 px targets, 16 px fields and the artist sheet.
3. Do not rename a class an e2e file still queries without updating the locator. Prefer a role or label. To find them, search `frontend/e2e` for the class name.
4. After any global CSS move, pop out Now Playing once. `copyStyles` must still see the sheet.
5. If you change a control's size, the `coarse:` rule must still win.
6. No sideways scroll and no element wider than its box on the screens you touched.
7. The no-raw-color test passes, and the screens you touched look right under the light fixture theme (`e2e/theme-fixtures.ts`). Add a new route to `e2e/themed-walk.spec.ts`.
8. Update [UI verification](ui-verification.md) only when a walk finds or closes a user-visible issue.

## Out of scope

- Syncing themes through the backend, a shared gallery, and fonts, radii or spacing in a person's own theme.
- shadcn, Base UI, cmdk, Vaul, sonner or Zustand. Native `dialog`, the palette and the existing sheets are enough.
- CSS modules per file.
