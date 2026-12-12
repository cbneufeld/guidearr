# Guidearr

A read-only TV and movie release guide powered by Sonarr and Radarr. Browse upcoming releases, check acquisition status, and open detailed cards without giving visitors direct access to your media managers.

## Features

- **TV Shows and Movies:** separate views with rolling date ranges and independent filters.
- **Week starts:** choose Today for rolling seven-day periods or Sunday for Sunday–Saturday calendar weeks. The dropdown applies to both views and remembers your choice in this browser when local storage is available.
- **Episode and movie details:** posters, full descriptions, air/release dates, runtime, genres, and other available metadata.
- **Acquisition status:** in library, grabbed/queued, downloading, waiting to import, needs attention, or waiting for release.
- **Compact sidebars:** collapsible, scrollable text filters for TV networks/streamers and genres; movie release types and genres.
- **Automatic local time:** the browser detects each visitor's time zone, including daylight-saving changes. TV times and day groupings adapt automatically; movie release dates remain date-only values.
- **Manual refresh:** schedules load when a view is first opened and when Refresh is clicked. Switching back to a loaded view reuses its snapshot; there is no background polling.
- **Private upstream connections:** API keys, Sonarr/Radarr addresses, and poster requests stay server-side.

The calendar starts today by default, or on the most recent Sunday when selected, and extends up to 28 days ahead. The first two tabs cover consecutive seven-day periods; Later contains the remaining dates. Movies show Digital and Physical releases by default, with Cinema available as an additional filter. One movie can appear on several release dates; counts represent release events, not unique movies.

### Calendar preferences

Use **Week starts** beside the date tabs:

- **Today** (default): **Next 7 Days** starts on the current local day; **Following 7 Days** covers the next seven.
- **Sunday**: **This Week** covers the current Sunday–Saturday week, including earlier days; **Next Week** covers the following Sunday–Saturday.
- **Later** covers the remaining dates through 28 days ahead in either mode.

Changing the preference updates cards, day lists, and counts without refetching schedules. Network, genre, and release-type filters are preserved; selected days are cleared in both views. The preference is per browser, not a server setting. If browser storage is blocked, the dropdown still works for the current page, but the choice is not remembered after reloading.

## Requirements

- Docker Engine with Docker Compose v2 or newer and a working image builder, **or** Node.js 24+ for direct development.
- Sonarr exposing its `/api/v3` API for live TV data.
- Optional Radarr exposing its `/api/v3` API for live movie data.
- Network access from the Guidearr container/server to the media managers.
- For public access: a domain and an HTTPS reverse proxy or suitable tunnel.

There are no runtime npm dependencies and no database.

## Quick start: demo

Clone the repository and start the synthetic TV/movie demo:

```sh
git clone https://github.com/cbneufeld/guidearr.git
cd guidearr
docker compose -f compose.demo.yaml up --build -d
```

Open **http://localhost:3030** on the Docker host. No Sonarr/Radarr credentials are needed.

Stop the demo before starting the live service because they use the same port:

```sh
docker compose -f compose.demo.yaml down
```

The supplied port binding is loopback-only. A browser on another computer cannot connect directly to the Docker host's LAN address; use the reverse proxy described below.

## Live setup: one `.env` file

Create the private configuration without overwriting an existing file:

```sh
if [ ! -f .env ]; then cp .env.example .env; fi
chmod 600 .env
```

Edit `.env` locally. Keep both services' settings in this file:

```dotenv
SONARR_URL=http://sonarr:8989
SONARR_API_KEY=replace-with-your-sonarr-api-key

RADARR_URL=
RADARR_API_KEY=

DEMO=false
```

- Find each application's API key under **Settings → General → Security**.
- Use a URL reachable **from inside the container**. A private LAN address works; a Docker service name works only on a shared Docker network.
- `localhost` inside Guidearr refers to Guidearr itself, not the NAS, Mac, or another container.
- Include any configured URL base, such as `https://media-manager.example/sonarr`.
- Use the final HTTPS URL if the server redirects HTTP to HTTPS. Guidearr rejects redirects deliberately.
- To enable Movies, set `RADARR_URL` (for example, `http://radarr:7878`) and Radarr's own `RADARR_API_KEY`. Leave both blank to keep Movies unconfigured while TV works.
- No separate API-key file or secret mount is required by Compose.

The sample service names are examples, not automatically created containers. If your existing Sonarr/Radarr services use a user-defined Docker network, attach Guidearr to that network. For example, merge this into `compose.yaml`, replacing the network name:

```yaml
services:
  guidearr:
    networks:
      - media

networks:
  media:
    external: true
    name: your_existing_media_network
```

Start the live service:

```sh
docker compose -f compose.yaml up --build -d
docker compose -f compose.yaml ps
```

Visit **http://localhost:3030**. The demo badge should be absent. Open Movies to check the Radarr connection.

After editing `.env`, recreate the service so Docker loads the changed values:

```sh
docker compose -f compose.yaml up -d
```

A plain `docker compose restart` does **not** reload environment values. After source changes, include `--build`.

When upgrading from a checkout using port 3000 or 3050, rebuild/recreate the service and use port **3030** instead. Update any existing reverse-proxy upstream to match; the bundled nginx example already uses 3030.

### Configuration notes

- `.env` and `secrets/` are ignored by Git. The Docker build uses an explicit file allowlist that also excludes `.env`.
- Compose passes only the configured connection variables and `DEMO` to the service. It does not publish these values to the browser.
- Docker administrators can inspect container environment variables. Protect access to the host and Docker daemon.
- A missing Radarr connection shows setup guidance rather than silently substituting demo movies.
- Schedule data is cached server-side for 30 seconds, so closely spaced manual refreshes may reuse a snapshot. During an upstream outage, older data may be served for up to 15 minutes with a visible warning.

## Public deployment with HTTPS

Use this arrangement:

**Visitors → HTTPS reverse proxy → Guidearr → private Sonarr/Radarr**

1. Point a hostname such as `guide.example.com` at the reverse proxy. Use dynamic DNS if your public IP changes.
2. Obtain a trusted TLS certificate and automate its renewal.
3. Expose only the reverse proxy's ports **80/443**. Do not forward Guidearr's port **3030**, Sonarr's **8989**, or Radarr's **7878** to the internet.
4. Apply request/connection limits at the proxy. Keep Sonarr/Radarr authentication enabled and their management interfaces private.

### nginx on the Docker host

`deploy/nginx.conf` is an example, not an automatically enabled configuration. It includes HTTPS redirection, TLS settings, security headers, and request/connection limits.

- Replace every `guide.example.com` and both certificate paths.
- Provision certificates **before** enabling the HTTPS configuration. nginx cannot start with nonexistent certificate files.
- Install it within nginx's `http {}` context, commonly through `/etc/nginx/conf.d/`.
- Keep its upstream as `http://127.0.0.1:3030` when nginx runs directly on the same host.
- Configure certificate renewal to reload nginx after successful renewal.

On a typical systemd Linux server, validate and reload after installing the configuration:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

If using Certbot's standalone certificate method, port 80 must be temporarily available for its challenge listener. If a proxy already serves other sites, use its existing ACME integration instead.

### Containerized or NAS-managed reverse proxy

Attach the proxy and Guidearr to a shared Docker network and use **`http://guidearr:3030`** as the upstream. Remove Guidearr's host `ports` mapping when the proxy reaches it through that network. Do not use loopback from another container: it points back to the proxy container.

Where practical, keep the public proxy network separate from the network containing Sonarr/Radarr; Guidearr can join both. Enable trusted TLS, forced HTTPS, and rate/connection limits in the proxy.

### DNS, tunnels, and privacy

- Add an IPv6 AAAA record only when IPv6 routing and firewall rules are configured correctly.
- If your ISP uses CGNAT, direct port forwarding may not work; an outbound tunnel is an alternative.
- Direct hosting reveals the site's public IP. Use an appropriate tunnel/proxy service if hiding your home's public IP is also a requirement.
- Never add public Sonarr/Radarr proxy locations just to make Guidearr work.

## Security boundary

Guidearr is **publicly viewable and has no built-in login**. Anyone who can reach it can read or scrape its published calendar and acquisition statuses. Put authentication at your reverse proxy if that is not what you want.

The backend exposes fixed read-only routes rather than a general-purpose proxy. Responses explicitly select public metadata and derived statuses; they omit credentials, upstream addresses, raw queue records, download-client details, and media paths. Artwork is served through validated local routes, and network graphics are bundled locally.

Containers run as a non-root user with a read-only filesystem, dropped capabilities, resource limits, and no-new-privileges. Upstream requests have deadlines, size/concurrency limits, bounded caches, and failure backoff.

These controls do not make the host immune to compromise or provide DDoS protection. Keep Docker, Node/base images, the proxy, and media managers updated. Never mount the Docker socket or media-manager configuration folders into Guidearr.

Serve the app through its backend, **not** by exposing the repository root through a static web server. A local root-level `guidearr.html`, if present, is the original design prototype with a legacy browser-side integration. It is intentionally ignored by Git and excluded from the deployed image because it may contain private connection settings. The running frontend is `public/index.html`.

## Development

With Node.js 24+ and npm available:

```sh
DEMO=true npm start
```

For live development, configure `.env` as above and run `npm start`. The direct Node listener defaults to `127.0.0.1:3030`; the container listens on its internal interface, with Compose restricting the published port to loopback.

No `npm install` is needed for the application or its unit tests.

### macOS with Colima

Docker Desktop is one option. A CLI-based alternative is:

```sh
brew install --formula docker colima docker-compose docker-buildx
colima start --cpu 2 --memory 2 --disk 20
```

Follow Homebrew's plugin-discovery instructions if `docker compose` or `docker buildx` is unavailable.

If using the isolated Docker profile created during this project's local setup:

```sh
export DOCKER_CONFIG="$HOME/.config/guidearr-docker"
colima start
```

Use that profile only if it exists on your machine. A normal server installation does not need it. The profile avoids an obsolete Docker Desktop credential-helper setting without replacing existing Docker authentication settings.

### Checks and tests

```sh
npm run check
npm test
```

The Node test runner uses mock upstream servers and synthetic metadata. Tests cover privacy filtering, read-only routes, queues/statuses, pagination, caches, failure isolation, timezone/DST behavior, week-start boundaries and browser preference persistence, and frontend rendering.

To run these checks inside the application image without installing Node on the host:

```sh
docker compose -f compose.yaml build
docker compose -f compose.yaml run --rm --no-deps \
  --volume "$PWD/test:/app/test:ro" \
  guidearr sh -c 'npm run check && npm test'
```

### Optional browser verification

Browser tooling is deliberately not a production dependency. Install a temporary Playwright copy and headless Chromium:

```sh
BROWSER_TOOLS="$(mktemp -d)"
npm install --prefix "$BROWSER_TOOLS" --no-package-lock --ignore-scripts \
  --no-audit --no-fund playwright@1.65.2
export PLAYWRIGHT_MODULE="file://$BROWSER_TOOLS/node_modules/playwright/index.mjs"
export PLAYWRIGHT_BROWSERS_PATH="$BROWSER_TOOLS/browsers"
node "$BROWSER_TOOLS/node_modules/playwright/cli.js" install chromium --only-shell
node scripts/verify-browser.mjs
node scripts/verify-timezones.mjs
```

These scripts start temporary local servers using synthetic data; they do not require real credentials. They cover desktop/mobile layouts, dialogs, combined filters, collapsible/scrollable sidebars, manual-only requests, multiple browser time zones, and DST transitions.

## Troubleshooting

**The logs only say “Guidearr is ready.”** This means the HTTP listener started, not that an upstream connection has been verified. Visit the relevant view or click Refresh to request its calendar.

```sh
docker compose -f compose.yaml logs --tail=50 guidearr
curl --fail --silent --show-error http://localhost:3030/healthz
```

`/healthz` checks the app's listener. To check the actual integrations without printing schedule data:

```sh
curl --fail --silent --show-error http://localhost:3030/api/schedule > /dev/null
curl --fail --silent --show-error http://localhost:3030/api/movies > /dev/null
```

**The schedule is unavailable.** Check the URL, API key, Docker networking, firewall, and any URL base. An HTTP-to-HTTPS redirect must be resolved by configuring the final HTTPS URL. Use a certificate trusted by the Node runtime; do not disable TLS verification.

**Both schedules fail in Colima, but Sonarr/Radarr are reachable from the Mac.** The VM's network path may need recovery, even when Guidearr's container is healthy. Compare host and container connectivity first; an HTTP 401 from an unauthenticated upstream request proves the service is reachable, not that the configured API key works. If connections are refused only inside Colima, restarting the VM can restore connectivity:

```sh
colima restart
docker compose -f compose.yaml ps
```

This briefly interrupts **all containers** in that Colima VM. Guidearr's restart policy should bring it back automatically. Retry both schedule checks above after the restart, then click Refresh or reload Guidearr. If the failure persists, investigate routing, VPN/firewall rules, and DNS rather than changing API keys or disabling TLS checks.

**Movies shows setup guidance.** Set both Radarr variables and recreate the container, then reload the browser.

**No titles appear.** Only tracked titles with dates in the visible calendar window appear. Check the date range and filters. Digital/Physical are the movie defaults; enable Cinema if needed. Titles without usable release dates cannot be placed on the calendar.

**Statuses differ from a media player.** “In library” reflects Sonarr/Radarr's file knowledge, not a guarantee that Plex/Jellyfin has indexed or can play the file. Queue failures display unknown status rather than guessing. Queue absence does not prove a title was never grabbed historically.

**Times look wrong.** Check the browser/device's time-zone setting and Guidearr's header indicator. No server-wide `TZ` value is needed for visitors. Movie release dates do not have invented air times and are not shifted between zones.

**Docker cannot find `docker-credential-desktop`.** Your existing Docker profile may reference a removed Desktop installation. Use a correctly configured profile, such as the isolated Colima profile above if already present; do not share Docker configuration containing authentication data.

Do not paste `.env`, API keys, `docker inspect` output, or resolved `docker compose config` output into public issues or chat.

## Project layout

- `server.js`: Node HTTP server, upstream services, filtering, caches, and poster routes.
- `public/`: deployed frontend and local network graphics.
- `compose.yaml` / `compose.demo.yaml`: live and demo container setups.
- `.env.example`: non-secret configuration template.
- `deploy/nginx.conf`: HTTPS reverse-proxy example.
- `test/`: automated Node tests and mock upstream services.
- `scripts/`: optional Playwright verification.
- `guidearr.html`, if present locally: original UI prototype, intentionally untracked and never deployed.

## License and artwork

Guidearr is licensed under the [GNU GPL version 3](LICENSE).

Selected network SVG paths are from [Simple Icons](https://simpleicons.org/) under CC0, alongside local typographic badges. See [public/networks.LICENSE](public/networks.LICENSE). Brand names and marks belong to their respective owners; no endorsement or affiliation is implied.
