# UI verification

The rules every screen keeps on desktop and on a phone, and how to walk the app to check them. Past walks and what they fixed are in the [UI verification log](history/ui-verification-log.md).

```
every route ──> 2 layouts (Classic, Listening room)
            ──> 2 themes  (built-in dark, light fixture)
            ──> widths    320  360  390  430  (phone, touch)
                          820  (tablet upright)   1280  (desktop)
            ──> per page: screenshot, probes, axe, look by eye
```

## Desktop and phone contract

A screen that breaks one of these is not done, in either layout.

- No page scrolls sideways. A long title, name or path is cut or clamped; it never widens the page or its card.
- Each page has exactly one visible `h1`.
- Axe finds nothing.
- On a touch screen (`pointer: coarse`) every control is at least 44px. Inline text links in running text may stay text-sized.
- Text controls are 16px on touch screens, so iOS Safari does not zoom on focus. No text is under 10px.
- Nothing sits behind the bars. The mini player, save bar, toasts and the last list row clear the bottom bar, the player and the safe-area insets. Offsets come from `--player-height`, `--nav-height` and the insets.
- The phone mini player is one row and hides while nothing plays. Now Playing on a phone is a screen of its own.
- Inner scrollers (lists, sheets, popovers, the lyrics panel) contain their overscroll.
- Error and loading states show in place of content, never above an empty list or a "0 songs" count.

## Accessibility

[`e2e/a11y.spec.ts`](../frontend/e2e/a11y.spec.ts) runs axe on every route, once per layout. The rules it cannot see:

- Every icon-only button has an `aria-label`.
- Virtual lists keep focus when a filter changes and use stable keys. They are a `role="region"` with a label.
- Escape closes popovers. The pet's chat gives focus back on Escape, and a layout switch returns focus to the chosen radio.
- Queue count changes are announced through an `aria-live="polite"` region. Selected rows carry `aria-current`; toggle chips carry `aria-pressed`.
- The touch rules sit last in the stylesheet, outside every cascade layer, so they win over a control's own size.

Still to check by hand: screen reader wording across whole flows, keyboard-only use of every interaction, focus under high contrast modes, and touch targets on a real device.

## Walk the app

1. Start the isolated test stack from [Testing](testing.md#browser-and-container-checks). Never walk your real install.
2. Serve invented data with long titles: `e2e/showcase-fixtures.ts`, or the search, library, player and queue fixtures. Restore a queue so the player shows.
3. Write a temporary Playwright script that visits every route at each width in the picture, with touch on the phone widths, in both layouts and both themes. Include the states: empty, loading, failed, dirty Settings, open sheets and popovers, a playing song.
4. On each page, screenshot it and probe for: sideways scroll, elements past the right edge, visible `h1` count, text controls under 16px, tap targets under 44px, and axe.
5. Look at every screenshot. On the light theme a dark patch is a colour that escaped the tokens.
6. Fix what you find, with a check in the spec for that screen (`e2e/phone.spec.ts` for phone layout). Add a dated entry to the [log](history/ui-verification-log.md) with what was found, fixed and left.

`e2e/themed-walk.spec.ts` repeats the theme part of this walk on every run.

### What emulation cannot show

Chromium emulation reports no safe-area insets and has no on-screen keyboard. These still need a real device:

- A notched iPhone in standalone mode (home-screen install): insets and the floating bars.
- iOS Safari's own scroll when a field takes focus, the keyboard animation and the predictive-text bar.
- Android Chrome with the keyboard open.

## Known limits

- Library albums, artists and tracks filter and sort on the server. Playlist sorts apply to the loaded list.
- Catalog search filters apply to loaded results, and its Filters panel says so.
- The saved play queue holds 500 songs, so Play all over a larger library plays the first 500. Shuffle plays the whole filtered library: the queue holds a window and the server fills the next one.
- Track browsing reads up to 50,000 songs, so a larger library shows the first 50,000.

## Further coverage

Not yet automated: card success and retry against a fixture API, coverage loading and failure, filter reactivity, slider keyboard behaviour, closing during a pending lookup, activity clear racing a new event, and the player and queue at small and tablet widths. This browser pass is not the full release acceptance suite.
