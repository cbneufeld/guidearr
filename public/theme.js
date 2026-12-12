(() => {
  const key = "guidearr.theme";
  const paletteKey = "guidearr.palette";
  const palettes = ["violet", "indigo", "ocean", "sky", "teal", "forest", "lime", "amber", "orange", "coral", "rose", "slate"];
  const root = document.documentElement;
  let theme = "dark";
  let palette = "violet";
  try {
    const saved = globalThis.localStorage?.getItem(key);
    if (saved === "light" || saved === "dark") theme = saved;
    const savedPalette = globalThis.localStorage?.getItem(paletteKey);
    if (palettes.includes(savedPalette)) palette = savedPalette;
  } catch { /* Appearance still works when browser storage is blocked. */ }
  root.dataset.theme = theme;
  root.dataset.palette = palette;

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.getElementById("theme-toggle");
    const update = () => {
      toggle.setAttribute("aria-checked", String(root.dataset.theme === "light"));
      toggle.title = root.dataset.theme === "light" ? "Switch to dark mode" : "Switch to daylight mode";
    };
    update();
    toggle.addEventListener("click", () => {
      root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
      try { globalThis.localStorage?.setItem(key, root.dataset.theme); }
      catch { /* The current page does not require persistent storage. */ }
      update();
    });

    const paletteToggle = document.getElementById("palette-toggle");
    const palettePanel = document.getElementById("palette-panel");
    const paletteOptions = [...palettePanel.querySelectorAll("[data-palette]")];
    const updatePalette = () => {
      for (const option of paletteOptions) {
        option.setAttribute("aria-pressed", String(option.dataset.palette === root.dataset.palette));
      }
    };
    const showPalette = (open, restoreFocus = false) => {
      palettePanel.hidden = !open;
      paletteToggle.setAttribute("aria-expanded", String(open));
      if (open) paletteOptions.find(option => option.dataset.palette === root.dataset.palette)?.focus();
      else if (restoreFocus) paletteToggle.focus();
    };
    updatePalette();
    paletteToggle.addEventListener("click", () => showPalette(palettePanel.hidden));
    for (const option of paletteOptions) {
      option.addEventListener("click", () => {
        if (!palettes.includes(option.dataset.palette)) return;
        root.dataset.palette = option.dataset.palette;
        try { globalThis.localStorage?.setItem(paletteKey, root.dataset.palette); }
        catch { /* Palette changes still work for the current page. */ }
        updatePalette();
        showPalette(false, true);
      });
    }
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !palettePanel.hidden) {
        event.preventDefault();
        showPalette(false, true);
      }
    });
    document.addEventListener("click", event => {
      if (!palettePanel.hidden && !palettePanel.contains(event.target) && !paletteToggle.contains(event.target)) {
        showPalette(false);
      }
    });

    const link = document.getElementById("build-info");
    fetch("/api/info", { signal: AbortSignal.timeout(10000) })
      .then(response => {
        if (!response.ok) throw new Error("Build information unavailable");
        return response.json();
      })
      .then(info => {
        if (typeof info.version !== "string" || !info.version || info.version.length > 128) return;
        let dateLabel = "development build";
        if (typeof info.buildDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(info.buildDate)) {
          const date = new Date(info.buildDate + "T00:00:00Z");
          if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === info.buildDate) {
            const month = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."][date.getUTCMonth()];
            dateLabel = `${month} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
          }
        }
        link.textContent = `${info.version} (${dateLabel})`;
        link.title = "View Guidearr on GitHub (opens in a new tab)";
      })
      .catch(() => { /* Keep the GitHub link and theme control usable if metadata is unavailable. */ });
  }, { once: true });
})();
