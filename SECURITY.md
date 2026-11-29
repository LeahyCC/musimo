# Security

## Reporting a vulnerability

Report privately to Colin Leahy at **ccleahy2020@gmail.com**, with subject `Musimo security report`. If GitHub's **Report a vulnerability** button is available on this repository's Security page, you may use that private channel instead. Do not post an exploit, credential or personal library data in a public issue.

Include the affected revision, deployment conditions, impact, minimal reproduction and any proposed fix. Use generated data. Share only what is needed to reproduce the issue. The maintainer may ask for more detail through the same private channel. No response deadline or bounty is promised.

## Supported versions

Musimo is in early development. Security fixes target the current development version; there is no maintained legacy branch or long-term support promise. Check release notes before updating a database or restoring an older image.

## Deployment boundaries

There is no login: anyone who can reach Musimo can use all of it, and a listener name is not a lock. Keep it on loopback or a trusted network, or put login and HTTPS at a [reverse proxy](docs/reverse-proxy.md), and never mount the Docker socket or run it privileged.

## Disclosure

Maintainers will assess reports and coordinate a fix and public notice where appropriate. Please allow a reasonable opportunity to investigate before disclosing exploitable details. This policy is not a guarantee of immunity, a paid testing agreement or permission to test installations operated by someone else.
