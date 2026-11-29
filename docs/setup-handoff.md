# Set up Musimo with an assistant

Copy the prompt into an assistant that can run commands on the computer that will host Musimo. A chat-only assistant can walk you through it. Leave blank what you do not know.

```
you fill in details --> assistant reads install.md (+ reverse-proxy.md) --> does the steps --> checks them --> leaves a setup note
```

## Copy this prompt

```text
Help me install and set up Musimo on my computer or server.

Repository: https://github.com/LeahyCC/musimo

My details, if known:
- Computer and operating system:
- Existing music folder(s):
- Folder where new downloads should go:
- Access needed: this computer only, home network, or remotely through Tailscale:
- Existing Musimo, or another music app (such as Navidrome) to bring listening history from:

Take it through to verified use. Run the commands yourself if you can; if not, give me a few exact commands at a time and wait. Never say you ran something you only described. Keep it short and plain. Find out what you can before asking. Default to local-only access and the default settings. If my music folder is unknown, use an isolated test folder while you ask.

1. Read the docs and inspect the host.
Clone the repository, or reuse an existing checkout after checking its revision, local changes, Compose project and data volume. Read docs/install.md and do what it says; check the code when a doc disagrees. Check the OS, CPU, disk space, Docker, used ports and existing containers and volumes. Install missing prerequisites from official instructions. If the image cannot run here, report the exact blocker.

2. Configure storage without touching my collection.
Follow "Music folders and permissions" in docs/install.md. Check every host path, drive letters included. Never delete an old app, remove volumes, reset a database, prune Docker or change ownership of music folders. Test one small write in the destination as the app's user, then remove only that file. Change settings in Settings, not with MUSIMO_ variables, which lock them.

3. Start Musimo.
Start it with the youtube profile, and use the same files and profiles for every update. Check docker compose ps, the logs, /api/health and Diagnostics. Save my destination and format, scan and wait for it to finish. To bring history from Navidrome, follow "Import listening state from Navidrome" in docs/player.md. A Deezer cookie is optional; I paste it in Settings, never in the chat.

4. Remote access, only if I asked for it.
Read docs/reverse-proxy.md and do it. Keep Musimo on loopback and keep other apps' Serve routes. Never turn on Funnel or port forwarding. Tell me who the tailnet rules let in: they can control the app. Run that doc's checks through the final HTTPS address. Remote access is unverified until a second device opens it.

5. Check the whole journey.
- Search, open an album and play a preview.
- If I have a collection, confirm a known file shows the right library badge.
- Download one recording I have the right to keep. Confirm the job finishes, the full file plays from the Library, its tags make sense and it is in the right host folder. A preview or a queued job is not a finished download.
- Open Download all albums on an artist and check the counts, without submitting a whole discography.
- Restart only the Musimo service. Confirm health, settings, the library and history survive and the page reconnects.
- Tell me if Musimo needs a login or a wake from sleep to start. Do not reboot without asking.
Never run repository tests against my real library. If a provider refuses, read the job error and docs/troubleshooting.md, and do not keep retrying. A provider failure is not a setup failure.

6. Leave a setup note.
Write a short private note outside tracked files, such as runtime/setup-notes.md: revision, checkout path, Compose files and profiles, URLs, music path mappings, the data volume name and test results, plus start, stop, logs, update and backup commands. Never use docker compose down -v.

Finish with my working URL, where music and state live, what passed and what is left. Call it done only when its checks pass.
```

Prerequisites and remote access: the [Docker Compose install guide](https://docs.docker.com/compose/install/) and the [Tailscale Serve reference](https://tailscale.com/docs/reference/tailscale-cli/serve).
