# flowboard

A personal whiteboard for process flows: draw boxes and arrows, pin sticky notes,
sketch with a pen, set your own symbology (box shapes, arrow kinds, marks) and play a
scenario along the flow. The first board is the PMC production flow from the
2026-12-04 field visit.

## Run

```sh
docker compose up -d --build
# http://127.0.0.1:8090  (bound to localhost only)
```

Boards are stored as JSON in `./data/<board>.json`. Back that folder up (or use
**Dışa aktar** in the UI). A board without a file in `data/` falls back to
`seeds/<board>.json`; **Sıfırla** reloads the seed.

Without Docker: `node server.mjs` (Node 20+, no dependencies).

## Boards

- `?b=<id>` picks a board; the board selector in the top bar lists them and creates new ones.
- `pmc-uretim` is generated from the static diagram:
  `node tools/import-pmc-diagram.mjs public/pmc-diagram.html seeds/pmc-uretim.json`

## Controls

| Input | Action |
|---|---|
| Drag empty area / middle button drag | pan |
| Wheel · Shift+wheel | scroll vertically · horizontally |
| Ctrl+wheel (trackpad pinch) | zoom |
| `B` + drag | draw a box (click = default size) |
| `N` · `P` · `E` · `V` | note · pen · eraser · select |
| Dot on a box / note edge | drag out an arrow (boxes and notes both connect) |
| Selected arrow end | drag onto another box / note to rewire |
| Pin on a note | lock it in place |
| `O` | player: scenario toggles, ←/→ step, space play/pause |
| `F` · `L` · `I` · `0` | fullscreen · legend · side panel · fit all |
| Ctrl+Z / Ctrl+Shift+Z | undo / redo |

## Notes

- Login required for everything except `/login` and `/healthz`. Users, password
  hashes (scrypt) and sessions live in `data/_users.json` / `data/_sessions.json`.
- First start creates `admin`: password from `FLOWBOARD_ADMIN_PASS`, otherwise a random
  one printed once to the log (`docker compose logs flowboard`). Admins manage users in the UI.
- Exposing it: keep the port on 127.0.0.1 and put a TLS reverse proxy in front. If the proxy
  runs on another machine, add `"<this machine's LAN IP>:8090:8090"` to the service's `ports`
  in a `compose.override.yml` (anyone on
  that LAN can then reach it over plain HTTP and spoof the client-IP header). The proxy
  must set `X-Forwarded-For` or, behind Cloudflare, `CF-Connecting-IP` (login rate limit
  is per client IP, `TRUST_PROXY=1`). Set
  `FORCE_SECURE_COOKIE=1` once it is served over HTTPS.
- Every logged-in user can read, overwrite and delete every board. Only give accounts to
  people you trust with all boards.
- Step detail text in seeds is rendered as HTML (it carries `<b>` markup). Import only
  board files you made.
