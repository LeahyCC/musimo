# musimo.app

The marketing site for Musimo: one landing page and a 404. Plain static files, no framework and no build step. Vercel serves this folder at https://musimo.app.

```
site/
  index.html, 404.html   the two pages
  tokens.css             colours, type and spacing (copied unchanged from the design)
  site.css, site.js      page styles and the little behaviour there is
  assets/                screenshots (WebP), the visualizer video and its poster
  fonts/                 Geist and Geist Mono, self-hosted
  logo/                  mark, wordmark and favicon SVGs
  og.png, og/og.html     the Open Graph image and the page it is rendered from
  vercel.json            clean URLs and one-day cache headers for assets and fonts
```

## Preview

```sh
npx serve site
```

Add `?theme=light` or `?theme=dark` to the URL to force a scheme. The page makes no requests outside its own origin: no font service, no CDN, no analytics, no cookies.

## Where the design came from

The musimo.app design handoff (November 2026): `Musimo Website Handoff` for notes, tokens, states and breakpoints, `Musimo Site`, `Musimo 404` and `Musimo OG Image` for the pages, plus `tokens.css` and the logo SVGs. The pages here are those canvases turned into static HTML, with the icons inlined and the fonts self-hosted. The copy comes from that design and the [README](../README.md). The install section shows the one-command `docker run` from the image, not the clone-and-build steps.

## Regenerating the pictures

The screenshots come from `docs/assets/`, made by `frontend/e2e/readme-shots.spec.ts` (see [Testing](../docs/testing.md)). After reshooting, convert the ones the page uses:

```sh
for f in now-playing listening-room search library downloads diagnostics phones octive-phone-room-after; do
  ffmpeg -y -i docs/assets/$f.png -c:v libwebp -quality 86 site/assets/$f.webp
done
for f in classic-home room-library room-now-playing classic-layout; do
  ffmpeg -y -i docs/assets/phones/$f.png -c:v libwebp -quality 86 site/assets/phones/$f.webp
done
```

The visualizer video and its poster come from `docs/assets/visualizer.gif`. H.264 needs even sizes, so the 645px-tall GIF is cropped to 644:

```sh
ffmpeg -y -i docs/assets/visualizer.gif -vf "crop=iw:ih-mod(ih\,2)" -c:v libx264 -pix_fmt yuv420p -movflags +faststart -an site/assets/visualizer.mp4
ffmpeg -y -i docs/assets/visualizer.gif -vf "crop=iw:ih-mod(ih\,2)" -c:v libvpx-vp9 -b:v 0 -crf 34 -an site/assets/visualizer.webm
ffmpeg -y -i docs/assets/visualizer.gif -vf "select=eq(n\,6)" -frames:v 1 -c:v libwebp -quality 86 site/assets/visualizer-poster.webp
```

Assets and fonts are cached for one day (`max-age=86400`), so a reshot picture under the same name reaches visitors within a day.

## Regenerating the Open Graph image

Serve the folder, open `/og/og.html` at 1200 x 630 and screenshot the `.og` element to `site/og.png`. With Playwright from `frontend/node_modules`:

```sh
npx serve site -l 4173
node -e "const {chromium}=require('./frontend/node_modules/playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1200,height:630}});await p.goto('http://localhost:4173/og/og.html',{waitUntil:'networkidle'});await p.evaluate(()=>document.fonts.ready);await p.locator('.og').screenshot({path:'site/og.png'});await b.close()})()"
```

`og/` and this README are listed in `.vercelignore`, so they are not deployed.
