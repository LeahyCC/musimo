# Live updates behind a proxy

Musimo has no login. To reach it from other devices, put it behind a proxy you trust (with a login if it leaves your LAN) or Tailscale Serve. Keep the UI and API on the same address.

```
browser --HTTPS--> proxy --------------------------> musimo:8765
                   keeps:
                   1 the original Host header
                   2 X-Forwarded-Proto (http or https)
                   3 no buffering, cache or compression on /api/events
```

`/api/events` is one long response (server-sent events). It sends a heartbeat every 15 seconds and asks the browser to reconnect after one second. The server keeps the last 5,000 events for replay; after that the page reloads a fresh snapshot. `/api/player/stream/{id}` serves byte ranges, so the proxy must pass `Range` headers through.

## nginx

```nginx
location /api/events {
    proxy_pass http://127.0.0.1:8765;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    gzip off;
    proxy_read_timeout 1h;
}
location / {
    proxy_pass http://127.0.0.1:8765;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## Caddy

Caddy sends `X-Forwarded-Proto` itself.

```caddyfile
music.example.test {
    reverse_proxy 127.0.0.1:8765 {
        flush_interval -1
    }
}
```

## Why writes get 403

Musimo refuses writes from another site with `403 Cross-origin writes are not allowed`. It decides with the browser's `Sec-Fetch-Site` header, which a page cannot fake, so its own page works behind a proxy and from a phone that uses another name. Browsers too old to send that header fall back to comparing `Origin` with the Host and scheme. That is why the proxy must keep the Host and send `X-Forwarded-Proto`.

The scheme only counts when it comes from a proxy Musimo trusts. Uvicorn trusts `FORWARDED_ALLOW_IPS`, which is loopback by default. On Docker Desktop the proxy often arrives from the Docker network gateway instead. Find the real address (`docker inspect <musimo-container>` and the connection peer), then add it in `compose.override.yaml`:

```yaml
services:
  musimo:
    environment:
      FORWARDED_ALLOW_IPS: 127.0.0.1,<observed-proxy-IP>
```

Recreate only Musimo with `docker compose up -d --no-deps musimo`. Use the exact address, never `*`, and never trust forwarded headers from the whole LAN. Check it again if the Docker network is recreated.

## Tailscale Serve

For private access from your tailnet, keep Musimo on loopback and use [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve). Run `tailscale serve status --json` first, keep any existing services, and pick a free HTTPS port. When 8765 is free:

```sh
tailscale serve --bg --https=8765 http://127.0.0.1:8765
```

Open the HTTPS address it prints on a tailnet device. The setting survives restarts. This is Serve, not public Funnel. Your tailnet access rules decide who can reach Musimo, and anyone who can reach it can control it. To remove only this one, run `tailscale serve --https=8765 off`.

## Check it works

Through the HTTPS address:

1. Open `/api/health`, the UI and `/api/events`.
2. POST `{"track_id":-1}` to `/api/jobs` from the page's origin. It must return 422 and create no job.
3. The same POST with a foreign `Origin` must return 403.

A working health check alone does not prove writes work.
