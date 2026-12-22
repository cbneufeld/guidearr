<p align="center">
  <img src="public/guidearr.png" alt="Guidearr logo" width="112" height="112">
</p>

<h1 align="center">Guidearr</h1>

A read-only TV and movie release guide powered by Sonarr and Radarr. Browse upcoming releases, check acquisition status, and open detailed cards without giving visitors direct access to your media managers.

## Features

- **TV Shows and Movies:** separate views with rolling date ranges and independent filters.
- **Week starts:** choose Today for rolling seven-day periods or any weekday for calendar weeks starting on that day. The dropdown applies to both views and remembers your choice in this browser when local storage is available.
- **Dark and daylight modes:** use the bottom-right footer switch to change the full guide's appearance. Dark is the default; your choice is remembered in this browser when storage is available.
- **Colour palettes:** the palette icon opens 12 colour-square accent choices, remembered independently of dark/daylight mode.
- **Build information:** a static footer at the bottom of the guide shows the version and UTC build date, linked to the Guidearr GitHub repository.
- **Guidearr branding:** a transparent header logo, multi-size favicon, and Apple touch icon share the project artwork.
- **Episode and movie details:** posters, full descriptions, air/release dates, runtime, genres, and other available metadata.
- **Acquisition status:** in library, grabbed/queued, downloading, waiting to import, needs attention, or waiting for release.
- **Compact sidebars:** collapsible, scrollable text filters for TV networks/streamers and genres; movie release types and genres.
- **Automatic local time:** the browser detects each visitor's time zone, including daylight-saving changes. TV times and day groupings adapt automatically; movie release dates remain date-only values.
- **Manual refresh:** schedules load when a view is first opened and when the footer's Refresh icon is clicked. Switching back to a loaded view reuses its snapshot; there is no background polling.
- **Private upstream connections:** API keys, Sonarr/Radarr addresses, and poster requests stay server-side.

The calendar starts today by default, or on the most recent occurrence of your selected weekday, and extends up to 28 days ahead. The first two tabs cover consecutive seven-day periods; Later contains the remaining dates. Movies show Digital and Physical releases by default, with Cinema available as an additional filter. One movie can appear on several release dates; counts represent release events, not unique movies.

### Calendar preferences

Use **Week starts** beside the date tabs:

- **Today** (default): **Next 7 Days** starts on the current local day; **Following 7 Days** covers the next seven.
- **Sunday through Saturday**: choose any weekday. **This Week** starts on its most recent occurrence, including earlier days; **Next Week** covers the following seven days. For example, Monday gives Monday–Sunday weeks, while Saturday gives Saturday–Friday weeks.
- **Later** covers the remaining dates through 28 days ahead in every mode.

Changing the preference updates cards, day lists, and counts without refetching schedules. Network, genre, and release-type filters are preserved; selected days are cleared in both views. The preference is per browser, not a server setting. If browser storage is blocked, the dropdown still works for the current page, but the choice is not remembered after reloading.

The bottom-right footer's **sun/moon switch** changes the entire UI without clearing guide filters or requesting schedules. The moon on the left indicates dark mode; the sun on the right indicates daylight mode. Its accessible label is “Daylight mode.” Beneath the utility controls, a GitHub link shows the deployed version and build date, for example **0.3.0-alpha (Dec. 12, 2026)**. The footer follows the guide in normal page flow rather than floating over schedule cards. Numbered development images show their full generated version. The date is the image's UTC build date, not the current visit date; direct source runs without image metadata show **development build** instead.

The compact, unboxed footer row places **Refresh** first, the **palette icon** second, and the sun/moon switch third. The picker opens upward and offers 12 colour squares in two rows of six: Violet (default), Indigo, Ocean, Sky, Teal, Forest, Lime, Amber, Orange, Coral, Rose, and Slate. Hover for a colour name; a border and checkmark identify the selected square. Each palette works in either theme, while status colours retain their meanings. Palette changes do not reload schedules or clear filters. Escape or clicking outside dismisses the picker. Theme and palette preferences are stored per browser; both still work for the current page if storage is blocked.

## Requirements

- Docker Engine with Docker Compose v2 or newer (a working image builder is only needed for source builds), **or** Node.js 24+ for direct development.
- Sonarr exposing its `/api/v3` API for live TV data.
- Optional Radarr exposing its `/api/v3` API for live movie data.
- Network access from the Guidearr container/server to the media managers.
- For public access: a domain and an HTTPS reverse proxy or suitable tunnel.

There are no runtime npm dependencies and no database.

## Quick start: published image

The publishing workflow provides **`ghcr.io/cbneufeld/guidearr:latest`** and **`ghcr.io/cbneufeld/guidearr:develop`** for **AMD64** and **ARM64** Linux devices. The supplied `compose.image.yaml` selects `develop` directly. Docker selects the matching architecture automatically. No Node.js installation, source checkout, or local image build is needed.

**Initial availability:** the image becomes available only after the publishing workflow has been pushed to GitHub and completed successfully. The package must also be made public for anonymous pulls; see [Image publishing](#image-publishing).

On the deployment device, create a directory and download the image-only Compose file and configuration template:

```sh
mkdir -p guidearr
cd guidearr
curl --fail --location --output compose.image.yaml \
  https://raw.githubusercontent.com/cbneufeld/guidearr/main/compose.image.yaml
curl --fail --location --output .env.example \
  https://raw.githubusercontent.com/cbneufeld/guidearr/main/.env.example
if [ ! -f .env ]; then cp .env.example .env; fi
chmod 600 .env
```

Edit `.env` privately with Sonarr/Radarr URLs reachable from the container and their API keys, following [Live setup](#live-setup-one-env-file). Then pull and start:

```sh
docker compose -f compose.image.yaml pull
docker compose -f compose.image.yaml up -d --wait
```

Open **`http://DEVICE_LAN_IP:3030`**. The live configurations publish port 3030 on all host interfaces, so keep access restricted to your trusted LAN with a firewall. Do not port-forward it to the internet. Guidearr has no built-in authentication.

The equivalent image download alone is:

```sh
docker pull ghcr.io/cbneufeld/guidearr:develop
```

Pulling does not start or update a running container. For subsequent upgrades, repeat `pull` followed by `up -d --wait`. Your `.env` remains on the device and is not part of the image. To pin a version, edit the `image:` value in `compose.image.yaml` to use an existing published tag, such as `1.0.0` after release tag `v1.0.0` has been published, or `sha-` followed by a full published commit hash.

Two rolling image channels are available after their respective branches have published successfully:

- **`latest`** follows `main`.
- **`develop`** follows the `develop` branch for testing changes before they reach `main`; it is selected in the supplied image-only Compose file.

To switch channels, edit the image directly, for example `image: ghcr.io/cbneufeld/guidearr:latest` for main builds or `image: ghcr.io/cbneufeld/guidearr:develop` for development builds, then repeat the Compose `pull` and `up -d --wait` commands. No tag environment variable is needed. To download the development image alone:

```sh
docker pull ghcr.io/cbneufeld/guidearr:develop
```

To preview the downloaded image without upstream connections, run:

```sh
DEMO=true docker compose -f compose.image.yaml up -d --wait
```

The same port is used for demo and live mode; run only one deployment per host port.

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

The source-build demo's port binding is loopback-only. A browser on another computer cannot connect directly to that demo's host port. The live `compose.yaml` and image-only `compose.image.yaml` instead bind port 3030 to all host interfaces for LAN access.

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

For live development, configure `.env` as above and run `npm start`. The direct Node listener defaults to loopback on port 3030. The container listens on its internal interface; the live Compose configurations publish port 3030 on all host interfaces for LAN access.

No `npm install` is needed for the application or its unit tests.

### Image publishing

`.github/workflows/docker-publish.yml` runs syntax checks and unit tests on pull requests to `main` or `develop`, pushes to either branch, version-tag pushes (`v*`), and manual runs. After tests pass, trusted main/develop/version-tag runs publish `linux/amd64` and `linux/arm64` images to GitHub Container Registry:

- **`latest`** tracks successful builds of `main`.
- **`develop`** tracks successful builds of `develop`, without changing `latest`.
- **Numbered development builds**, such as **`0.3.0-alpha.42`**, identify a particular workflow run alongside the moving `develop` tag.
- **`sha-<full-commit-hash>`** identifies a published source revision.
- Semantic version tags such as **`v1.0.0`** publish image tags **`1.0.0`** and **`1.0`**. Version-tag builds do not move either rolling channel.

Maintainers can also manually run the workflow on a feature branch to publish a preview under **`sha-<full-commit-hash>`** only. Feature-branch previews do not change `latest`, `develop`, numbered development tags, or semantic-version tags. Ordinary feature-branch pushes do not publish, and pull-request runs remain test-only.

The workflow uses GitHub's automatically provided `GITHUB_TOKEN` with package-write permission only in the publishing job. No Docker Hub account, personal access token, Sonarr/Radarr credentials, or custom repository secret is required. Pull-request runs only test the app and cannot publish. Action references are pinned to immutable commits. The image build uses the existing `.dockerignore` allowlist to exclude private configuration and unrelated files.

#### Automatic development versions

Each successful build of `develop` gets a version derived from the base in `package.json` and GitHub's workflow run number. With base `0.3.0-alpha`, run 42 publishes both `:develop` and `:0.3.0-alpha.42`, plus the existing SHA tag. Rerun attempt 2 publishes `:0.3.0-alpha.42.2` instead of replacing the original numbered tag. Manual runs on `develop` also receive numbered versions. Run numbers are workflow-wide, so gaps between development build numbers are normal.

The workflow updates `package.json` **only in its build workspace**, before Docker copies it into the image, and sets the `org.opencontainers.image.version` image label to the same version. It does not commit a bump, create a Git tag, or change the base version in your checkout. `main` and explicit release builds retain the source package version and their existing image-channel behavior.

Minor/patch changes remain intentional: edit the source version when moving to a new development series or release. For a base without a prerelease suffix, such as `0.3.0`, development builds use `0.3.0-dev.42`. Build metadata (`+...`) is omitted from generated development versions because Docker tags cannot contain `+`.

To deploy a particular development build, use its published tag directly, for example `image: ghcr.io/cbneufeld/guidearr:0.3.0-alpha.42`, then pull and recreate the container. To check the version inside a running container:

```sh
docker exec guidearr node -p "require('./package.json').version"
```

`scripts/build-version.mjs` implements version generation and is covered by unit and isolated-workspace tests. It runs only during publishing; no version environment variable is needed in your deployment `.env`.

Docker records a public `build-info.json` inside the image. Published images use the workflow's image-created date; local image builds use their build date in UTC. The read-only `/api/info` endpoint exposes only the actual package version and validated date for the footer, independently of Sonarr/Radarr availability. No credentials, upstream settings, or private paths are included.

For the first publication:

1. Commit and push the workflow to `main`, then check **Actions → Test and publish Docker image** for a successful run. GitHub Actions must be enabled, with policy allowing the pinned GitHub/Docker actions and package publishing.
2. Under your GitHub profile's **Packages**, open the `guidearr` container package and its **Package settings**. Change the package visibility to **Public**. A public source repository does not automatically make its container package public.
3. Verify anonymous access with `docker pull ghcr.io/cbneufeld/guidearr:latest`.

If an existing package rejects publication, grant this repository access under the package's **Manage Actions access** settings. A private package requires registry authentication to pull; changing it to public enables anonymous downloads. To retry a build, use the workflow's **Run workflow** button and select `main` or `develop` for the desired channel. The `develop` branch must contain this workflow before pushes to it can publish the development image.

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
  --volume "$PWD/scripts:/app/scripts:ro" \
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
node scripts/verify-appearance.mjs
node scripts/verify-artwork.mjs
```

These scripts start temporary local servers using synthetic data; they do not require real credentials. They cover desktop/mobile layouts, dialogs, combined filters, collapsible/scrollable sidebars, manual-only requests, multiple browser time zones, DST transitions, both appearance modes, persisted theme choices, and the linked version/build date.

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
- `compose.image.yaml`: standalone pull-based deployment using the published GHCR image.
- `.github/workflows/docker-publish.yml`: tests and multi-architecture image publishing.
- `.env.example`: non-secret configuration template.
- `deploy/nginx.conf`: HTTPS reverse-proxy example.
- `test/`: automated Node tests and mock upstream services.
- `scripts/`: optional Playwright verification.
- `guidearr.html`, if present locally: original UI prototype, intentionally untracked and never deployed.

## License and artwork

The repository's social preview banner is [`artwork/guidearr-social-preview.png`](artwork/guidearr-social-preview.png), a 1280×640 PNG under 1 MB. Upload it in **Settings → Social preview → Edit → Upload an image** on GitHub. This setting is separate from the README logo and must be applied on GitHub. Regenerate the banner with `python scripts/generate-social-preview.py` in a development environment with Pillow installed.

The Guidearr header logo and browser icons are generated from the maintainer-supplied artwork. The transparent master is `public/guidearr.png`; header and favicon variants use the `guidearr` filename prefix. To regenerate them from the original JPEG, run `python scripts/generate-icons.py /path/to/guidearr.jpeg` in a development environment with Pillow installed. This is optional image tooling, not an application/runtime dependency. The generator removes only edge-connected light background and preserves the enclosed white ring.

Guidearr is licensed under the [GNU GPL version 3](LICENSE).

Network, streaming-service and supported movie-studio badges use bundled vector logos, not generic-font imitations. Unknown networks retain an initials fallback; unknown studios retain their names. The sidebar uses text labels for readability. Artwork comes from [Simple Icons](https://simpleicons.org/) and Wikimedia Commons; per-logo sources and terms are recorded in `public/brand-artwork.json` and [public/networks.LICENSE](public/networks.LICENSE). No external artwork requests are made at runtime. Brand names and marks belong to their respective owners; no endorsement or affiliation is implied.
