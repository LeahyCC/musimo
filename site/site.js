// musimo.app page behaviour. The page reads fine without this file; it only adds:
// ?theme=light|dark, the nav glass after 8px of scroll, the layout switch, the copy button,
// and pausing the visualizer video under reduced motion.
;(() => {
  const root = document.documentElement
  root.classList.add('js')

  // Runs in <head>, before first paint, so a forced theme never flashes the other one.
  const theme = new URLSearchParams(location.search).get('theme')
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme

  const SCROLL_GLASS_PX = 8
  const COPIED_MS = 2200

  const layouts = {
    classic: {
      name: 'Classic',
      img: '/assets/now-playing.webp',
      alt: 'Now Playing in the Classic layout, with the library sidebar on the left and Up next on the right.',
      caption: 'A sidebar with your library and playlists, and the stage for whatever is playing.',
    },
    room: {
      name: 'Listening room',
      img: '/assets/listening-room.webp',
      alt: 'The Listening room layout. A slim icon rail on the left, the Home page in the middle, and the player docked on the right with the artwork, the transport and Up next.',
      caption: "The player and Up next stay docked on the right, beside whatever you're browsing.",
    },
  }

  const setupNav = () => {
    const nav = document.getElementById('nav')
    if (!nav) return
    const update = () => nav.classList.toggle('is-scrolled', window.scrollY > SCROLL_GLASS_PX)
    addEventListener('scroll', update, { passive: true })
    update()
  }

  // A two-option radio group: click picks, arrow keys move and pick, only the checked one is tabbable.
  const setupLayoutSwitch = () => {
    const group = document.querySelector('[data-layout-switch]')
    const img = document.querySelector('[data-layout-img]')
    const caption = document.querySelector('[data-layout-caption]')
    if (!group || !img || !caption) return
    const buttons = [...group.querySelectorAll('[data-layout]')]

    const pick = (button, focus) => {
      const layout = layouts[button.dataset.layout]
      if (!layout) return
      for (const b of buttons) {
        const on = b === button
        b.setAttribute('aria-checked', String(on))
        b.tabIndex = on ? 0 : -1
      }
      if (focus) button.focus()
      img.src = layout.img
      img.alt = layout.alt
      const name = document.createElement('b')
      name.textContent = layout.name
      caption.replaceChildren(name, `. ${layout.caption}`)
    }

    for (const b of buttons) b.addEventListener('click', () => pick(b, false))
    group.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
      if (!step) return
      e.preventDefault()
      const current = buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true')
      pick(buttons[(current + step + buttons.length) % buttons.length], true)
    })
  }

  // Clipboard API needs a secure context; fall back to a hidden textarea elsewhere.
  const writeClipboard = async (text) => {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return
    }
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    if (!ok) throw new Error('copy failed')
  }

  const setupCopy = () => {
    const button = document.querySelector('[data-copy-target]')
    const status = document.querySelector('[data-copy-status]')
    const code = button && document.getElementById(button.dataset.copyTarget)
    if (!button || !code) return
    let timer

    button.addEventListener('click', async () => {
      // The command exactly as shown, without the "$ " prompt and its padding.
      const copy = code.cloneNode(true)
      for (const p of copy.querySelectorAll('.prompt')) p.remove()
      try {
        await writeClipboard(copy.textContent)
      } catch {
        if (status) status.textContent = 'Could not copy. Select the command and copy it by hand.'
        return
      }
      button.classList.add('is-copied')
      if (status) status.textContent = 'Command copied'
      clearTimeout(timer)
      timer = setTimeout(() => {
        button.classList.remove('is-copied')
        if (status) status.textContent = ''
      }, COPIED_MS)
    })
  }

  // CSS already swaps the video for its still; this stops the hidden video from playing.
  const setupMotion = () => {
    const video = document.querySelector('.viz-video')
    if (!video) return
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const apply = () => {
      if (query.matches) video.pause()
      else video.play().catch(() => {})
    }
    query.addEventListener('change', apply)
    if (query.matches) {
      video.removeAttribute('autoplay')
      video.preload = 'none'
      video.pause()
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    setupNav()
    setupLayoutSwitch()
    setupCopy()
    setupMotion()
  })
})()
