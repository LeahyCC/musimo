import { MINUTE_MS } from './time'

/** Hands `text` to the browser as a JSON file called `name`. Nothing leaves this machine. */
export function downloadJson(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  // Safari only starts a download from a link that is in the document, and it reads the blob
  // some time after click() returns, so the link is attached and the URL is given a minute.
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), MINUTE_MS)
}
