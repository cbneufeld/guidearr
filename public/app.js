
import { groupSchedule, statusLabel, episodeMatchesFilters } from "/schedule.js";
import { networkBrand } from "/networks.js";
import { RELEASE_TYPES, groupMovieSchedule, filteredMovieDays, movieSections, movieDetail, createMovieDemo } from "/movies.js";
import { browserTimeZone, zonedDayKey, addCalendarDays, calendarDayLabel, formatInZone, formatClock, zoneDescription, tabDateRange, WEEK_START_DAYS } from "/timezone.js";

const WEEK_START_KEY = "guidearr.weekStart";
const isWeekStart = value => value === "today" || WEEK_START_DAYS.includes(value);
function savedWeekStart() {
  try {
    const value = globalThis.localStorage?.getItem(WEEK_START_KEY);
    return isWeekStart(value) ? value : "today";
  }
  catch { return "today"; }
}
const CONFIG = { DEMO: false, DAYS_PAST: 6, DAYS_AHEAD: 28, USE_24H: true, TIME_ZONE: browserTimeZone(), WEEK_START: savedWeekStart() };
let viewerDay = zonedDayKey(new Date(), CONFIG.TIME_ZONE);

const $app = document.getElementById("app");
const $sb = document.getElementById("sidebar");
const $tabs = document.getElementById("tabs");
const $dialog = document.getElementById("episode-dialog");
const $detail = document.getElementById("episode-detail");
const $mediaTabs = document.getElementById("media-tabs");
const $weekStart = document.getElementById("week-start");
$weekStart.value = CONFIG.WEEK_START;
const fmtTime = d => formatClock(d, CONFIG.TIME_ZONE, CONFIG.USE_24H);

let STATE = { tab: "week", selDay: null, nets: new Set(), genres: new Set(),
  collapsed: new Set(), scrolls: new Map(), sidebarScroll: 0 };
let DATA = null;
let VIEW = "tv";
const VIEW_STATES = {
  tv: STATE,
  movies: { tab: "week", selDay: null, types: new Set(["digital", "physical"]), genres: new Set(),
    collapsed: new Set(), scrolls: new Map(), sidebarScroll: 0 }
};
const CACHE = { tv: null, movies: null };
const PENDING = new Map();
let moviesConfigured = false;

function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
function networkMark(name) {
  const brand = networkBrand(name);
  if (!brand.label) return "";
  return brand.id
    ? `<svg class="network-logo" viewBox="0 0 120 44" role="img" aria-label="${esc(brand.label)}"><title>${esc(brand.label)}</title><use href="/networks.svg#${brand.id}"></use></svg>`
    : `<span class="network-fallback" role="img" aria-label="${esc(brand.label)}" title="${esc(brand.label)}">${esc(brand.initials)}</span>`;
}
const finaleLabel = ep => ({ series: "Series finale", season: "Season finale", midseason: "Mid-season finale" })[ep.finaleType] || "";
const dayKey = d => zonedDayKey(d, CONFIG.TIME_ZONE);
const inRange = (key, [a, b]) => a <= key && key <= b;

/* ---------------- demo dataset ---------------- */
// Same shape Sonarr's API returns: series list + calendar episodes + queue records.
const DEMO = (() => {
  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const at = (offDays, h, m) => { const d = new Date(base); d.setDate(d.getDate() + offDays); d.setHours(h, m, 0, 0); return d; };

  const posters = {
    1: ["Deep Field", "#1c2b52", "#4a6cc9"],
    2: ["Marrow Hall", "#2b1832", "#8a4a6e"],
    3: ["Kitchen Prodigy", "#3a2410", "#d99136"],
    4: ["Night Shift EMT", "#101c2c", "#3fa7d6"],
    5: ["Green Valley", "#12291a", "#63b46a"],
    6: ["Starlight Café", "#2e1230", "#c25fb0"],
    7: ["Iron Coast", "#22262b", "#8b99a8"],
    8: ["Ancient Wonders", "#302211", "#c2a24e"]
  };
  const mkPoster = (id) => {
    const [title, c1, c2] = posters[id];
    const words = title.toUpperCase().split(" ");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
      <rect width="300" height="450" fill="url(#g)"/>
      <circle cx="150" cy="180" r="90" fill="#ffffff" opacity="0.08"/>
      <circle cx="150" cy="180" r="55" fill="#ffffff" opacity="0.08"/>
      ${words.map((w, i) => `<text x="150" y="${360 + i * 34}" font-family="Arial" font-size="30" font-weight="bold" fill="#fff" text-anchor="middle">${w}</text>`).join("")}
    </svg>`;
    return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
  };

  const seriesList = [1,2,3,4,5,6,7,8].map(id => ({
    id,
    title: posters[id][0],
    network: { 1:"Netflix", 2:"HBO", 3:"Netflix", 4:"AMC", 5:"BBC One", 6:"Disney+", 7:"Prime Video", 8:"Apple TV+" }[id],
    images: [{ coverType: "poster", url: mkPoster(id) }]
  }));

  // episodes array: [seriesId, offset, hour, minute, season, episode, title, overview, hasFile, inQueue, finaleType]
  const raw = [
    [4, 0, 21, 0, 4, 12, "Golden Hour", "A multi-car pileup pushes the night crew to their limit as a trainee takes her first lead call.", true, false, null],
    [4, 0, 21, 0, 4, 13, "Ghosts of Interstate 9", "Still rattled from the crash, the squad responds to a fire that may have been set deliberately.", false, true, null],
    [1, 0, 22, 0, 2, 8, "Event Horizon Blues", "The crew wakes to find the ship four light-months off course — and their logs disagree about how it happened.", false, true, null],
    [3, 0, 19, 30, 9, 13, "Dessert Week", "Towers of chocolate and a soufflé challenge decide who reaches the semifinal.", true, false, null],
    [7, 0, 20, 15, 1, 6, "Dead Reckoning", "A fog closes the harbour and the compass stops agreeing with the stars.", false, false, null],

    [1, 1, 22, 0, 2, 9, "Cold Boot", "Kesh attempts a manual restart of the drive, forcing the crew to relive the same eleven minutes again and again.", false, false, null],
    [5, 1, 21, 0, 3, 5, "The Shepherd's Path", "Ellie defends a farmer accused of theft, while a stranger buys the mill — sight unseen.", false, false, null],
    [2, 1, 21, 45, 1, 7, "Whispers in the Wainscoting", "Inspector Rooke maps every voice in the house — and finds one more than there are residents.", true, false, null],
    [6, 1, 19, 15, 2, 10, "Cocoa Crisis", "A bean shortage threatens the menu; Marco launches a guerrilla hot-chocolate delivery service.", false, true, null],

    [2, 2, 21, 45, 1, 8, "The Locked Nursery", "Mid-season finale. The nursery door opens by itself, and everyone downstairs hears a lullaby they knew as children.", false, false, "midseason"],
    [8, 2, 20, 0, 1, 4, "City of Cedar", "In Lebanon's mountains, researchers uncover a temple predating Rome — and argue over what it was for.", false, false, null],
    [3, 2, 19, 30, 9, 14, "Semifinal: Around the World", "Four chefs, four continents, ninety minutes — and one shocking elimination.", false, false, null],
    [7, 2, 20, 15, 1, 7, "The Long Watch", "Season finale. Alone at the wheel, Cas locks eyes with something swimming beneath the ship.", false, false, "season"],

    [5, 3, 21, 0, 3, 6, "Haymarket", "The village fair brings old rivals to one tent — and Ellie's witness list shrinks by one.", false, false, null],
    [1, 3, 22, 0, 2, 10, "Signal Ghost", "A distress beacon repeats a message nobody remembers sending.", false, false, null],
    [4, 3, 21, 0, 4, 14, "Code Black Weather", "A storm flooding the interstate turns the whole shift into triage.", false, false, null],
    [6, 3, 19, 15, 2, 11, "The Slow Roast", "Marco finally enters the county brisket championship, with his grandmother's recipe and his mother watching.", false, false, null],

    [2, 4, 21, 45, 1, 9, "What the Rain Brought", "The garden yields something buried long before the family bought the house.", false, false, null],
    [8, 4, 20, 0, 1, 5, "Island of Giants", "On Flores, stone tools older than expected rewrite the island's human timeline.", false, false, null],
    [3, 4, 19, 30, 9, 15, "The Grand Final", "Two chefs, one menu, and a dish that must tell their whole story in five plates.", false, false, null],

    [5, 5, 21, 0, 3, 7, "The Verdict", "Series finale. The jury returns — and the mill's new owner is sitting in the gallery.", false, false, "series"],
    [1, 5, 22, 0, 2, 11, "Horizon, Part 1", "With the drive failing, the crew votes on whether to wake the sleepers early.", false, false, null],
    [7, 5, 20, 15, 2, 1, "New Waters", "Season premiere. Eighteen months after the wreck, Cas signs on to a survey vessel with a familiar map.", false, false, null],

    [4, 6, 21, 0, 4, 15, "First Lead Call", "Chloe runs her first scene without supervision — a derelict factory with people still inside.", false, false, null],
    [2, 6, 21, 45, 1, 10, "The Portrait Room", "A restorer's ultraviolet lamp reveals a second painting beneath the first.", false, false, null],
    [1, 6, 22, 0, 2, 12, "Horizon, Part 2", "Season finale. The vote splits the crew; someone powers the drive anyway.", false, false, "season"],

    [1, 8, 22, 0, 3, 1, "Driftwood", "Season premiere. Eighteen months after Salt & Ash, Mara docks at a port that has learned to live without her.", false, false, null],
    [2, 9, 21, 45, 1, 11, "The Gardener's Boy", "A familiar face from the garden's past turns up claiming kinship.", false, false, null],
    [6, 9, 19, 15, 2, 12, "Sourdough Rising", "Marco's starter goes missing on finals week; suspicion falls on the pastry class.", false, false, null],
    [5, 10, 21, 0, 3, 8, "Footpath Law", "A rambling dispute escalates when Ellie discovers who really owns the footpath.", false, false, null],
    [8, 10, 20, 0, 1, 6, "Valley of Kings", "Egypt's workers' village reveals pay slips, love letters and the first recorded strike.", false, false, null],
    [4, 11, 21, 0, 4, 16, "Overpass", "A botched lane closure strands dozens of drivers as a heat advisory lands.", false, false, null],
    [3, 12, 19, 30, 10, 1, "Back to Basics", "Season premiere. Twelve new chefs arrive — and the first test is dinner service at sea.", false, false, null],
    [1, 13, 22, 0, 3, 2, "Tidal Charts", "The harbourmaster's logs point to a wreck nobody has ever confirmed.", false, false, null],
    [7, 14, 20, 15, 2, 2, "Pressure Drop", "The survey vessel dives the old wreck site — and loses contact with the tether.", false, false, null],
    [5, 15, 21, 0, 3, 9, "Common Ground", "Ellie takes a case that puts her at odds with the parish council she just joined.", false, false, null],
    [6, 16, 19, 15, 2, 13, "Off the Bone", "Marco judges a butcher's contest and meets a rival who cooks like his grandmother.", false, false, null],
    [2, 17, 21, 45, 1, 12, "Guests Unknown", "The house's booking ledger lists visitors for dates that haven't happened yet.", false, false, null],
    [8, 18, 20, 0, 1, 7, "Halls of Mountain Kings", "An Iron Age hoard in Norway hints at a chieftain's rise and violent fall.", false, false, null],
    [4, 19, 21, 0, 4, 17, "Flashover", "The crew revisits the factory fire on the anniversary, with new evidence in hand.", false, false, null],
    [1, 20, 22, 0, 3, 3, "Pilot Error", "A charter pilot's confession clashes with the tide tables Mara has rebuilt.", false, false, null],
    [7, 22, 20, 15, 2, 3, "Descent", "Season finale. The tether camera finds the wreck's hold — and it's not empty.", false, false, "season"],
    [5, 23, 21, 0, 3, 10, "Harvest", "Mid-season finale. The fair's grand draw decides more than the raffle prize.", false, false, "midseason"],
    [6, 25, 19, 15, 2, 14, "Family Meal", "Staff dinner becomes a burial ground for secrets when the health inspector arrives.", false, false, null],
    [2, 26, 21, 45, 1, 13, "Threshold", "Series finale. Rooke stands in the nursery at last — and it answers back.", false, false, "series"],
    [3, 27, 19, 30, 10, 2, "Fire Service", "The contestants cook for firefighters at a coastal station; one dish lights the judges' hearts.", false, false, null]
  ];

  const downloading = new Set();
  const days = new Map();
  const networks = new Map();
  let epId = 1000;
  const episodes = [];

  for (const [sid, off, h, m, sn, en, title, ov, hasFile, inQ, finale] of raw) {
    const s = seriesList.find(x => x.id === sid);
    const air = at(off, h, m);
    const ep = {
      id: epId++, seriesId: sid, seasonNumber: sn, episodeNumber: en,
      title, overview: ov, hasFile, finaleType: finale,
      airDateUtc: air.toISOString(),
      runtime: 45,
      series: { ...s, year: 2026, genres: sid === 8 ? ["Documentary"] : sid === 3 ? ["Reality"] : sid === 1 ? ["Drama", "Science Fiction"] : ["Drama"], certification: "TV-14",
        status: "continuing", overview: "Follow the characters as each new episode brings unexpected challenges." }
    };
    episodes.push(ep);
    if (inQ) downloading.add(ep.id);
    const key = dayKey(air);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push({ ep, dt: air });
    const nk = s.network.toLowerCase();
    if (!networks.has(nk)) networks.set(nk, { display: s.network, count: 0 });
    networks.get(nk).count++;
  }

  return {
    episodes, seriesList,
    queue: { records: [...downloading].map(id => ({ episodeId: id })) },
    days, networks, posters: Object.fromEntries(seriesList.map(s => [s.id, s.images[0].url])), downloading
  };
})();

/* ---------------- data loading ---------------- */
async function load() {
  syncTimeZone();
  const view = VIEW;
  if (PENDING.has(view)) return PENDING.get(view);
  const request = loadView(view);
  PENDING.set(view, request);
  try { await request; }
  finally {
    PENDING.delete(view);
    if (VIEW === view) document.getElementById("refresh").disabled = false;
  }
}

function syncTimeZone() {
  const zone = browserTimeZone();
  const today = zonedDayKey(new Date(), zone);
  const zoneChanged = CONFIG.TIME_ZONE !== zone;
  const changed = zoneChanged || today !== viewerDay;
  const indicator = document.getElementById("time-zone");
  indicator.textContent = "Local time: " + zoneDescription(zone);
  indicator.title = "TV times follow your browser’s time zone and daylight-saving rules. Movie release dates do not shift.";
  if (!changed) return;
  rememberSidebar();
  closeEpisode();
  CONFIG.TIME_ZONE = zone;
  viewerDay = today;
  if (zoneChanged) for (const state of Object.values(VIEW_STATES)) state.selDay = null;
  // Raw UTC episodes and date-only release events remain in each snapshot.
  if (CACHE.tv) CACHE.tv = groupSchedule(CACHE.tv, CONFIG);
  if (CACHE.movies) CACHE.movies = groupMovieSchedule(CACHE.movies, CONFIG);
  DATA = CACHE[VIEW];
  if (DATA) {
    render(DATA.days, DATA.networks);
    updateRange();
  }
}

function filterButton(attribute, key, label, selected, count = "") {
  return `<button type="button" class="net-item${selected ? " on" : ""}" ${attribute}="${esc(key)}" aria-pressed="${selected}" aria-label="Filter ${esc(label)}" title="${esc(label)}">
    <span class="box" aria-hidden="true">✓</span><span class="network-name">${esc(label)}</span><span class="cnt">${count}</span></button>`;
}

function filterSection(id, title, content, selected = 0, footer = "") {
  const labelId = `${VIEW}-${id}-heading`;
  return `<details class="sb-box filter-section" data-filter-section="${id}" data-filter-view="${VIEW}"${STATE.collapsed.has(id) ? "" : " open"}>
    <summary class="sb-title filter-summary" id="${labelId}" data-filter-summary="${id}">
      <span>${esc(title)}</span>${selected ? `<span class="filter-count">${selected}<span class="sr-only"> selected</span></span>` : ""}
    </summary><div class="filter-scroll" data-filter-scroll="${id}" tabindex="0" role="group" aria-labelledby="${labelId}">
      <div class="net-list">${content}</div></div>${footer}</details>`;
}

function rememberSidebar() {
  const state = VIEW_STATES[$sb.dataset.view];
  if (!state || $sb.childElementCount === 0) return;
  state.sidebarScroll = $sb.scrollTop;
  for (const section of $sb.querySelectorAll("[data-filter-section]")) {
    const id = section.dataset.filterSection;
    if (section.open) state.collapsed.delete(id); else state.collapsed.add(id);
  }
  for (const list of $sb.querySelectorAll("[data-filter-scroll]")) {
    if (list.closest("details")?.open) state.scrolls.set(list.dataset.filterScroll, list.scrollTop);
  }
}

function updateSidebar(html) {
  const active = document.activeElement;
  const focus = active && $sb.contains(active) ? { tag: active.tagName, data: { ...active.dataset } } : null;
  rememberSidebar();
  $sb.innerHTML = html;
  $sb.dataset.view = VIEW;
  for (const list of $sb.querySelectorAll("[data-filter-scroll]")) list.scrollTop = STATE.scrolls.get(list.dataset.filterScroll) || 0;
  if (focus) {
    const target = [...$sb.querySelectorAll("button, summary, [data-filter-scroll]")].find(element =>
      element.tagName === focus.tag && Object.entries(focus.data).every(([key, value]) => element.dataset[key] === value));
    target?.focus({ preventScroll: true });
  }
  $sb.scrollTop = STATE.sidebarScroll;
}

function showMovieSetup() {
  $tabs.replaceChildren();
  $sb.replaceChildren();
  document.getElementById("range").textContent = "";
  $app.innerHTML = '<div class="empty setup-note"><h2>Connect your movies</h2><p>Add your Radarr address and API key to the server’s .env file, then recreate the container.</p><p>TV Shows will keep working while Movies is not configured.</p></div>';
}

async function loadView(view) {
  if (view === "movies" && !CONFIG.DEMO && !moviesConfigured) {
    if (VIEW === view) showMovieSetup();
    return;
  }
  document.getElementById("refresh").disabled = true;
  $app.innerHTML = '<div class="loader">Loading schedule…</div>';
  $tabs.replaceChildren();
  rememberSidebar();
  $sb.replaceChildren();
  try {
    let d;
    if (CONFIG.DEMO && view === "movies") {
      d = groupMovieSchedule(createMovieDemo(new Date(), CONFIG.TIME_ZONE), CONFIG);
    } else if (CONFIG.DEMO) {
      const episodes = DEMO.episodes.map((ep, index) => ({
        ...ep,
        poster: DEMO.posters[ep.seriesId],
        status: ep.hasFile ? "available" : DEMO.downloading.has(ep.id)
          ? ["queued", "downloading", "importing"][index % 3]
          : new Date(ep.airDateUtc) > new Date() ? "waiting" : "missing"
      }));
      d = groupSchedule({ episodes }, CONFIG);
    } else {
      const res = await fetch(view === "movies" ? "/api/movies" : "/api/schedule", { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error("Schedule unavailable");
      const response = await res.json();
      d = view === "movies" ? groupMovieSchedule(response, CONFIG) : groupSchedule(response, CONFIG);
    }
    CACHE[view] = d;
    const state = VIEW_STATES[view];
    if (view === "tv") state.nets = new Set([...state.nets].filter(n => d.networks.has(n)));
    state.genres = new Set([...state.genres].filter(n => d.genres.has(n)));
    if (VIEW === view) {
      DATA = d;
      render(d.days, d.networks);
      updateRange();
    }
  } catch {
    if (VIEW === view) {
      $tabs.replaceChildren();
      $sb.replaceChildren();
      $app.innerHTML = '<div class="error"><h2>Guidearr couldn’t load the schedule</h2><p>' +
        (view === "movies" ? 'Movies are temporarily unavailable. TV Shows can still be opened.' : 'Please try again shortly. Movies can still be opened.') + '</p></div>';
    }
  }
}

function updateRange() {
  document.getElementById("range").textContent = CONFIG.DEMO ? "sample month" :
    DATA?.updatedAt ? "Updated " + fmtTime(new Date(DATA.updatedAt)) : "";
}

async function setView(view) {
  syncTimeZone();
  if (!Object.hasOwn(VIEW_STATES, view) || view === VIEW) return;
  rememberSidebar();
  closeEpisode();
  VIEW = view;
  STATE = VIEW_STATES[view];
  DATA = CACHE[view];
  for (const button of $mediaTabs.querySelectorAll("[data-view]")) {
    const active = button.dataset.view === VIEW;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  document.title = "Guidearr — " + (view === "movies" ? "Movies" : "TV Shows");
  document.getElementById("refresh").disabled = PENDING.has(view);
  updateRange();
  if (DATA) render(DATA.days, DATA.networks);
  else await load();
}

/* ---------------- tab helpers ---------------- */
function tabRange(tab, now) {
  return tabDateRange(tab, CONFIG, now);
}
function tabLabel(tab) {
  const rolling = CONFIG.WEEK_START === "today";
  return { week: rolling ? "Next 7 Days" : "This Week", nextweek: rolling ? "Following 7 Days" : "Next Week", later: "Later" }[tab] || "Period";
}

function setWeekStart(value) {
  if (!isWeekStart(value)) return;
  CONFIG.WEEK_START = value;
  $weekStart.value = value;
  try { globalThis.localStorage?.setItem(WEEK_START_KEY, value); }
  catch { /* The control still works when browser storage is unavailable. */ }
  for (const state of Object.values(VIEW_STATES)) state.selDay = null;
  closeEpisode();
  syncTimeZone();
  if (DATA) render(DATA.days, DATA.networks);
}

/* ---------------- rendering ---------------- */
function epPassesNet(entry) {
  return episodeMatchesFilters(entry.ep, STATE);
}

function renderTabs(days, ranges) {
  const defs = ["week", "nextweek", "later"];
  let html = "";
  for (const t of defs) {
    const range = ranges[t];
    const cnt = [...days.keys()].filter(k => inRange(k, range)).reduce((n, k) => n + days.get(k).length, 0);
    html += `<button class="tab${STATE.tab === t ? " active" : ""}" data-tab="${t}">${tabLabel(t)}<span class="tcnt">${cnt}</span></button>`;
  }
  $tabs.innerHTML = html;
}

function renderSidebar(days, networks, range, todayKey) {
  rememberSidebar();
  const label = tabLabel(STATE.tab);
  const keys = [...days.keys()].filter(k => inRange(k, range)).sort();

  // ---- calendar box (vertical) ----
  let html = `<div class="sb-box">
    <div class="sb-title">Days — ${esc(label)}</div>
    <div class="mc-days">`;
  for (const key of keys) {
    const total = days.get(key).length;
    const isToday = key === todayKey;
    const sel = STATE.selDay === key;
    html += `<div class="mc-day${isToday ? " today" : ""}${sel ? " sel" : ""}" data-day="${key}" title="${esc(calendarDayLabel(key))}">
      <span class="d-dow">${esc(calendarDayLabel(key, { weekday: "short" }))}</span>
      <span class="d-num">${Number(key.slice(8))}</span>
      <span class="d-count">${total ? total + (VIEW === "movies" ? " rel" : " ep") : ""}</span>
    </div>`;
  }
  if (!keys.length) html += `<div class="net-none">No days in this range</div>`;
  html += `</div>
    <button class="mc-all" data-action="whole-period">${STATE.selDay ? "← Show all of " + esc(label) : "Whole period"}</button>
  </div>`;

  if (VIEW === "movies") {
    let types = "";
    for (const [type, label] of Object.entries(RELEASE_TYPES)) {
      types += filterButton("data-release-type", type, label, STATE.types.has(type));
    }
    html += filterSection("release-types", "Release types", types, STATE.types.size,
      '<p class="filter-help">Cinema does not imply download availability.</p>');
    let genres = "";
    for (const [genre, info] of [...DATA.genres].sort((a, b) => a[1].display.localeCompare(b[1].display))) {
      genres += filterButton("data-genre", genre, info.display, STATE.genres.has(genre), info.count);
    }
    if (!DATA.genres.size) genres += '<div class="net-none">No genre data available</div>';
    html += filterSection("genres", "Genres", genres, STATE.genres.size,
      '<button class="mc-all" data-action="reset-movies">Reset movie filters</button>');
    updateSidebar(html);
    return;
  }

  // ---- networks box ----
  const nets = [...networks.entries()].sort((a, b) => b[1].count - a[1].count);
  let networkFilters = "";
  for (const [lower, info] of nets) {
    const on = STATE.nets.has(lower);
    networkFilters += filterButton("data-network", lower, info.display, on, info.count);
  }
  if (!nets.length) networkFilters += '<div class="net-none">No network data available</div>';
  html += filterSection("networks", "Networks & Streamers", networkFilters, STATE.nets.size,
    `<button class="sb-clear${STATE.nets.size ? " show" : ""}" data-action="clear-networks">Clear filter${STATE.nets.size > 1 ? "s" : ""}</button>`);
  let genres = "";
  for (const [genre, info] of [...DATA.genres].sort((a, b) => a[1].display.localeCompare(b[1].display))) {
    genres += filterButton("data-genre", genre, info.display, STATE.genres.has(genre), info.count);
  }
  if (!DATA.genres.size) genres = '<div class="net-none">No genre data available</div>';
  html += filterSection("genres", "Genres", genres, STATE.genres.size,
    `<button class="sb-clear${STATE.genres.size ? " show" : ""}" data-action="clear-genres">Clear genres</button>`);
  updateSidebar(html);
}

function render(days, networks) {
  const now = new Date();
  const todayKey = dayKey(now);
  const ranges = Object.fromEntries(["week", "nextweek", "later"].map(tab => [tab, tabRange(tab, now)]));
  const range = ranges[STATE.tab];
  if (VIEW === "movies") {
    const filtered = filteredMovieDays(DATA, STATE);
    renderTabs(filtered, ranges);
    renderSidebar(filtered, undefined, range, todayKey);
    const keys = [...filtered.keys()].filter(k => inRange(k, range) &&
      (!STATE.selDay || STATE.selDay === k)).sort();
    const warning = DATA.stale ? "Radarr is temporarily unavailable. Showing an older movie schedule; statuses may have changed." :
      DATA.queueAvailable === false ? "Movie download status is temporarily unavailable for some titles." : "";
    const empty = DATA.days.size ? "No releases match this period and the selected filters." : "No tracked movie releases are scheduled in this period.";
    $app.innerHTML = (warning ? `<div class="notice" role="status">${esc(warning)}</div>` : "") +
      (movieSections(filtered, keys, esc, now, CONFIG.TIME_ZONE) || `<div class="empty">${empty}</div>`);
    return;
  }
  days = new Map([...days].map(([key, entries]) => [key, entries.filter(epPassesNet)]).filter(([, entries]) => entries.length));
  renderTabs(days, ranges);
  renderSidebar(days, networks, range, todayKey);

  let note = "";
  if (STATE.nets.size) {
    const names = [...STATE.nets].map(l => networks.get(l)?.display || l).join(", ");
    note = `<div class="filtered-note">Showing only: ${esc(names)}</div>`;
  }
  if (STATE.genres.size) {
    const names = [...STATE.genres].map(genre => DATA.genres.get(genre)?.display || genre).join(", ");
    note += `<div class="filtered-note">Genres: ${esc(names)}</div>`;
  }

  const keys = [...days.keys()].filter(k => inRange(k, range)).sort();
  const visibleKeys = STATE.selDay ? keys.filter(k => k === STATE.selDay) : keys;
  const tomorrowKey = addCalendarDays(todayKey, 1);
  let sections = "";
  for (const key of visibleKeys) {
    const list = days.get(key).sort((a, b) => a.dt - b.dt);
    if (!list.length) continue;
    const isToday = key === todayKey;
    const isTomorrow = key === tomorrowKey;
    let heading, hero = false;
    if (isToday) { heading = "Today · " + calendarDayLabel(key, { weekday: "long", month: "short", day: "numeric" }); hero = true; }
    else if (isTomorrow) heading = "Tomorrow · " + calendarDayLabel(key, { weekday: "long", month: "short", day: "numeric" });
    else heading = calendarDayLabel(key, { weekday: "long", month: "long", day: "numeric" });

    sections += `<div class="day-section">
      <div class="day-title${hero ? " hero" : ""}"><h2>${esc(heading)}</h2><span class="count">${list.length} episode${list.length > 1 ? "s" : ""}</span></div>
      <div class="cards">`;

    for (const { ep, dt } of list) {
      const series = ep.series || {};
      const net = series.network || "";
      const sNum = String(ep.seasonNumber).padStart(2, "0");
      const eNum = String(ep.episodeNumber).padStart(2, "0");
      const img = ep.poster;
      const imgTag = img
        ? `<img class="poster" src="${esc(img)}" alt="" loading="lazy">`
        : `<div class="poster-placeholder" aria-hidden="true"></div>`;

      const { label: status, cls } = statusLabel(ep, now, fmtTime);

      const finale = finaleLabel(ep) ? " · " + finaleLabel(ep) : "";

      sections += `<article class="card" role="button" tabindex="0" data-episode="${ep.id}" aria-haspopup="dialog" aria-controls="episode-dialog" aria-label="${esc((series.title || "Unknown series") + " — " + (ep.title || "TBA") + " — S" + sNum + "E" + eNum)}">
        ${imgTag}
        <div class="body">
          <div class="card-heading">
            <div class="meta">${esc(fmtTime(dt))}<span class="ep">S${sNum}E${eNum}</span><span class="show-title">${esc(series.title || "Unknown series")}</span></div>
            ${net ? `<span class="card-network" title="${esc(net)}">${networkMark(net)}</span>` : ""}
          </div>
          <h3>${esc(ep.title || "TBA")}</h3>
          <div class="desc">${esc(ep.overview || "No description available yet.")}</div>
          <div class="status ${cls}">${esc(status)}${finale}</div>
        </div>
      </article>`;
    }
    sections += "</div></div>";
  }

  if (!sections) {
    sections = '<div class="empty">Nothing matches the current filters. Try clearing the network or genre filters, or picking another day.</div>';
  }
  const warning = DATA.stale
    ? "Sonarr is temporarily unavailable. Showing an older schedule; statuses may have changed."
    : DATA.queueAvailable === false ? "Download status is temporarily unavailable for some episodes." : "";
  if (!DATA.days.size) sections = '<div class="empty">No episodes scheduled in this period.</div>';
  $app.innerHTML = (warning ? '<div class="notice" role="status">' + esc(warning) + '</div>' : '') + note + sections;
}

/* ---------------- interactions ---------------- */
let detailTrigger = null;
function openEpisode(id, trigger) {
  const ep = DATA?.episodes.find(ep => ep.id === Number(id));
  if (!ep) return;
  const series = ep.series || {};
  const air = new Date(ep.airDateUtc);
  const { label, cls } = statusLabel(ep, new Date(), fmtTime);
  const fields = [
    ["Episode", `Season ${ep.seasonNumber} · Episode ${ep.episodeNumber}`],
    ["Air date", formatInZone(air, CONFIG.TIME_ZONE, { weekday: "long", year: "numeric", month: "long", day: "numeric" })],
    ["Air time", fmtTime(air)],
    ["Time zone", zoneDescription(CONFIG.TIME_ZONE, air)],
    ["Runtime", ep.runtime ? `${ep.runtime} minutes` : null],
    ["Network / streamer", series.network],
    ["Series year", series.year],
    ["Genres", series.genres?.join(", ")],
    ["Certification", series.certification],
    ["Series status", ({ continuing: "Continuing", ended: "Ended", upcoming: "Upcoming" })[series.status]],
    ["Absolute episode", ep.absoluteEpisodeNumber],
    ["Finale", finaleLabel(ep)]
  ].filter(([, value]) => value);
  $detail.innerHTML = `<div class="detail-layout">
    <div class="detail-art">${ep.poster ? `<img class="detail-poster" src="${esc(ep.poster)}" alt="${esc(series.title || "Series")} poster">` : '<div class="detail-no-poster">No poster available</div>'}
      ${networkMark(series.network)}</div>
    <div class="detail-body">
      <p class="detail-series">${esc(series.title || "Unknown series")}</p>
      <h2 id="episode-title">${esc(ep.title || "Title to be announced")}</h2>
      <p class="detail-status ${cls}">${esc(label)}</p>
      ${DATA.stale ? '<p class="notice">Showing cached data; availability may have changed.</p>' : ""}
      <h3>Episode overview</h3>
      <p id="episode-summary" class="detail-overview">${esc(ep.overview || "No episode description available yet.")}</p>
      <dl class="detail-facts">${fields.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>
      ${series.overview ? `<section class="detail-about"><h3>About the series</h3><p class="detail-overview">${esc(series.overview)}</p></section>` : ""}
      ${DATA.updatedAt ? `<p class="detail-updated">Status last checked ${esc(formatInZone(new Date(DATA.updatedAt), CONFIG.TIME_ZONE, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }))}. Use Refresh for updates.</p>` : ""}
    </div></div>`;
  detailTrigger = trigger || document.activeElement;
  if (!$dialog.open) $dialog.showModal();
  document.body.classList.add("modal-open");
}
function closeEpisode() { if ($dialog.open) $dialog.close(); }
function openMovie(eventId, trigger) {
  if (VIEW !== "movies" || !DATA) return;
  const event = DATA.events.find(event => event.id === eventId);
  const movie = event && DATA.movies.find(movie => movie.id === event.movieId);
  if (!movie) return;
  $detail.innerHTML = movieDetail({ movie, event }, DATA, esc);
  detailTrigger = trigger || document.activeElement;
  if (!$dialog.open) $dialog.showModal();
  document.body.classList.add("modal-open");
}
document.getElementById("episode-close").addEventListener("click", closeEpisode);
$dialog.addEventListener("cancel", event => { event.preventDefault(); closeEpisode(); });
$dialog.addEventListener("close", () => {
  document.body.classList.remove("modal-open");
  if (detailTrigger?.isConnected) detailTrigger.focus();
  detailTrigger = null;
});
$sb.addEventListener("toggle", event => {
  const section = event.target;
  if (!section.isConnected || !section.dataset.filterSection || !$sb.contains(section)) return;
  const state = VIEW_STATES[section.dataset.filterView];
  if (!state) return;
  if (section.open) {
    state.collapsed.delete(section.dataset.filterSection);
    const list = section.querySelector("[data-filter-scroll]");
    if (list) list.scrollTop = state.scrolls.get(section.dataset.filterSection) || 0;
  } else state.collapsed.add(section.dataset.filterSection);
}, true);
$sb.addEventListener("scroll", event => {
  const list = event.target;
  if (!list.dataset?.filterScroll) return;
  const section = list.closest("details");
  const state = VIEW_STATES[section?.dataset.filterView];
  if (state && section.open) state.scrolls.set(list.dataset.filterScroll, list.scrollTop);
}, true);
// Both pointer-down and click must be outside the card: selecting text must not close it.
let backdropPressed = false;
const onBackdrop = event => {
  if (event.target !== $dialog) return false;
  const rect = $dialog.getBoundingClientRect();
  return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
};
$dialog.addEventListener("pointerdown", event => { backdropPressed = onBackdrop(event); });
$dialog.addEventListener("click", event => {
  if (backdropPressed && onBackdrop(event)) closeEpisode();
  backdropPressed = false;
});
$app.addEventListener("click", event => {
  syncTimeZone();
  const card = event.target.closest("[data-episode], [data-movie-event]");
  if (card?.dataset.movieEvent) openMovie(card.dataset.movieEvent, card);
  else if (card) openEpisode(card.dataset.episode, card);
});
$app.addEventListener("keydown", event => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const card = event.target.closest("[data-episode], [data-movie-event]");
  if (!card) return;
  event.preventDefault();
  if (card.dataset.movieEvent) openMovie(card.dataset.movieEvent, card);
  else openEpisode(card.dataset.episode, card);
});
function setTab(tab) { syncTimeZone(); STATE.tab = tab; STATE.selDay = null; render(DATA.days, DATA.networks); }
function pickDay(key) { syncTimeZone(); STATE.selDay = key; render(DATA.days, DATA.networks); }
function toggleNet(lower) {
  if (STATE.nets.has(lower)) STATE.nets.delete(lower); else STATE.nets.add(lower);
  render(DATA.days, DATA.networks);
}
function clearNets() { STATE.nets.clear(); render(DATA.days, DATA.networks); }

document.getElementById("refresh").addEventListener("click", load);
$weekStart.addEventListener("change", event => setWeekStart(event.target.value));
$mediaTabs.addEventListener("click", event => {
  const button = event.target.closest("[data-view]");
  if (button) setView(button.dataset.view);
});
$tabs.addEventListener("click", event => {
  const tab = event.target.closest("[data-tab]");
  if (tab && DATA) setTab(tab.dataset.tab);
});
$sb.addEventListener("click", event => {
  syncTimeZone();
  if (!DATA) return;
  if (event.target.closest("[data-filter-summary]")) { rememberSidebar(); return; }
  const target = event.target.closest("[data-day], [data-network], [data-release-type], [data-genre], [data-action]");
  if (!target) return;
  if (target.hasAttribute("data-day")) pickDay(target.dataset.day);
  else if (target.hasAttribute("data-genre") || (VIEW === "movies" && target.hasAttribute("data-release-type"))) {
    const type = target.hasAttribute("data-release-type");
    const set = type ? STATE.types : STATE.genres;
    const key = type ? target.dataset.releaseType : target.dataset.genre;
    if (set.has(key)) set.delete(key); else set.add(key);
    STATE.selDay = null;
    render(DATA.days, DATA.networks);
  }
  else if (VIEW === "movies" && target.dataset.action === "reset-movies") {
    STATE.types = new Set(["digital", "physical"]);
    STATE.genres.clear(); STATE.selDay = null;
    render(DATA.days);
  }
  else if (target.hasAttribute("data-network")) toggleNet(target.dataset.network);
  else if (target.dataset.action === "whole-period") pickDay(null);
  else if (target.dataset.action === "clear-networks") clearNets();
  else if (target.dataset.action === "clear-genres") {
    STATE.genres.clear();
    STATE.selDay = null;
    render(DATA.days, DATA.networks);
  }
});
$app.addEventListener("error", event => {
  if (event.target.matches("img.poster")) event.target.classList.add("poster-hidden");
}, true);

async function start() {
  syncTimeZone();
  try {
    const res = await fetch("/api/mode", { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error();
    const mode = await res.json();
    CONFIG.DEMO = mode.demo === true;
    moviesConfigured = mode.moviesConfigured === true;
    document.getElementById("mode").hidden = !CONFIG.DEMO;
    await load();
  } catch {
    $app.innerHTML = '<div class="error">Guidearr is unavailable. Reload the page to try again.</div>';
  }
}
globalThis.addEventListener?.("focus", syncTimeZone);
document.addEventListener?.("visibilitychange", () => { if (!document.hidden) syncTimeZone(); });
start();
