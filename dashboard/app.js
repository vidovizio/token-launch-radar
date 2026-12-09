(function () {
  "use strict";

  const data = window.RADAR;
  if (!data || !Array.isArray(data.rows) || !Array.isArray(data.live)) {
    throw new Error("Radar data is missing or malformed.");
  }

  const rows = data.rows;
  const bySlug = new Map(rows.map((row) => [row.slug, row]));
  const watchlist = new Set(data.watchlist);
  const elements = {
    asOf: document.getElementById("as-of"),
    footerDate: document.getElementById("footer-date"),
    scanned: document.getElementById("scanned-count"),
    watchlist: document.getElementById("watchlist-count"),
    board: document.getElementById("board-count"),
    global: document.getElementById("global-multiple"),
    visible: document.getElementById("visible-count"),
    search: document.getElementById("search"),
    category: document.getElementById("category-filter"),
    chain: document.getElementById("chain-filter"),
    minimum: document.getElementById("minimum-filter"),
    watchOnly: document.getElementById("watchlist-filter"),
    body: document.getElementById("board-rows"),
    empty: document.getElementById("empty-state"),
    detail: document.getElementById("detail"),
    live: document.getElementById("live-strip"),
  };
  let sortKey = "implied_value_usd";
  let sortDirection = -1;

  // Query param support for screenshots: ?watch=1 to show watchlist only, ?detail=slug to open detail
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("watch") === "1") elements.watchOnly.checked = true;
    const detailSlug = params.get("detail");
    if (detailSlug) window.location.hash = detailSlug;
  } catch {}

  const dollars = (value) => {
    if (value === null || value === undefined || !Number.isFinite(value)) return "—";
    return new Intl.NumberFormat("en-US", {
      style: "currency", currency: "USD", maximumFractionDigits: 0,
      notation: Math.abs(value) >= 1e9 ? "compact" : "standard",
    }).format(value);
  };
  const compact = (value) => {
    if (value === null || value === undefined || !Number.isFinite(value)) return "—";
    return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
  };
  const pct = (value) => value === null || value === undefined ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
  const age = (value) => value === null || value === undefined
    ? "Unknown"
    : value < 90 ? `${value}d` : `${Math.floor(value / 365)}y ${Math.floor((value % 365) / 30)}m`;
  const factor = (value) => `${value.toFixed(3)}×`;
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  elements.asOf.textContent = data.as_of;
  elements.footerDate.textContent = data.as_of;
  elements.scanned.textContent = new Intl.NumberFormat("en-US").format(data.protocols_scanned);
  elements.watchlist.textContent = new Intl.NumberFormat("en-US").format(data.watchlist_size);
  elements.board.textContent = new Intl.NumberFormat("en-US").format(data.board_size);
  elements.global.textContent = `${data.global_multiple.toFixed(2)}×`;
  document.getElementById("shrinkage-k").textContent = data.validation.chosen_k;
  document.getElementById("growth-weight").textContent = data.validation.chosen_growth_weight;
  document.getElementById("validation-results").textContent =
    `${data.validation.peer_count} peer records (${data.validation.scored_peer_count} scored) · ` +
    `k = ${data.validation.chosen_k} · growth weight = ${data.validation.chosen_growth_weight} · ` +
    `median |log10 error| = ${data.validation.median_abs_log10_error.toFixed(4)} · ` +
    `within 2× = ${(data.validation.within_2x_share * 100).toFixed(1)}% · ` +
    `within 5× = ${(data.validation.within_5x_share * 100).toFixed(1)}%.`;

  function addOptions(select, values) {
    [...new Set(values)].sort((a, b) => a.localeCompare(b)).forEach((value) => {
      select.append(make("option", "", value));
    });
  }
  addOptions(elements.category, rows.map((row) => row.category));
  addOptions(elements.chain, rows.flatMap((row) => row.chains));

  function filteredRows() {
    const term = elements.search.value.trim().toLocaleLowerCase();
    const category = elements.category.value;
    const chain = elements.chain.value;
    const minimum = elements.minimum.value === "" ? 0 : Number(elements.minimum.value);
    return rows.filter((row) => {
      if (term && ![row.name, row.slug, row.category, ...row.chains].join(" ").toLocaleLowerCase().includes(term)) return false;
      if (category && row.category !== category) return false;
      if (chain && !row.chains.includes(chain)) return false;
      if (elements.watchOnly.checked && !watchlist.has(row.slug)) return false;
      if (row.implied_value_usd < minimum) return false;
      return true;
    }).sort((a, b) => {
      let comparison;
      const left = a[sortKey];
      const right = b[sortKey];
      if (sortKey === "chains") comparison = a.chains.join(", ").localeCompare(b.chains.join(", "));
      else if (typeof left === "number" && typeof right === "number") comparison = left - right;
      else comparison = String(left ?? "").localeCompare(String(right ?? ""));
      return comparison * sortDirection || a.rank - b.rank;
    });
  }

  function renderRows() {
    const visible = filteredRows();
    elements.body.replaceChildren();
    visible.forEach((row) => {
      const tr = make("tr");
      tr.tabIndex = 0;
      tr.dataset.slug = row.slug;
      const rank = make("td", "rank-cell numeric", String(row.rank));
      const name = make("td", "protocol-cell");
      const nameLine = make("span");
      nameLine.append(document.createTextNode(row.name));
      if (watchlist.has(row.slug)) nameLine.append(make("small", "watch-badge", "WATCH"));
      name.append(nameLine);
      const category = make("td", "", row.category);
      const chains = make("td", "", row.chains.join(", ") || "—");
      const tvl = make("td", "numeric", dollars(row.tvl_usd));
      const change = make("td", `numeric ${row.change_7d > 0 ? "positive" : row.change_7d < 0 ? "negative" : ""}`, pct(row.change_7d));
      const protocolAge = make("td", "numeric", age(row.age_days));
      const implied = make("td", "numeric value-cell", dollars(row.implied_value_usd));
      tr.append(rank, name, category, chains, tvl, change, protocolAge, implied);
      tr.addEventListener("click", () => { window.location.hash = row.slug; });
      tr.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          window.location.hash = row.slug;
        }
      });
      elements.body.append(tr);
    });
    elements.visible.textContent = `${visible.length} / ${rows.length}`;
    elements.empty.hidden = visible.length > 0;
  }

  document.querySelectorAll("th button[data-sort]").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.sort;
      if (sortKey === key) sortDirection *= -1;
      else {
        sortKey = key;
        sortDirection = key === "rank" || key === "name" || key === "category" || key === "chains" ? 1 : -1;
      }
      document.querySelectorAll("th button[data-sort]").forEach((item) => {
        item.classList.toggle("active", item.dataset.sort === sortKey);
        item.querySelector("span").textContent = item.dataset.sort === sortKey ? (sortDirection > 0 ? "↑" : "↓") : "";
      });
      renderRows();
    });
  });
  [elements.search, elements.category, elements.chain, elements.minimum, elements.watchOnly].forEach((control) => {
    control.addEventListener(control === elements.search || control === elements.minimum ? "input" : "change", renderRows);
  });

  function addDetailStat(container, label, value) {
    const box = make("div", "detail-stat");
    box.append(make("span", "", label), make("strong", "", value));
    container.append(box);
  }

  function openDetail(slug) {
    const row = bySlug.get(slug);
    if (!row) {
      elements.detail.hidden = true;
      return;
    }
    document.getElementById("detail-rank").textContent = `RANK ${String(row.rank).padStart(3, "0")}`;
    document.getElementById("detail-name").textContent = row.name;
    document.getElementById("detail-meta").textContent = `${row.category} · ${row.chains.join(", ") || "No chain listed"}`;
    const stats = document.getElementById("detail-stats");
    stats.replaceChildren();
    addDetailStat(stats, "TVL", dollars(row.tvl_usd));
    addDetailStat(stats, "7-day change", pct(row.change_7d));
    addDetailStat(stats, "Protocol age", age(row.age_days));
    addDetailStat(stats, "Implied value", dollars(row.implied_value_usd));
    const factors = document.getElementById("model-factors");
    factors.replaceChildren();
    [
      ["Peer multiple", `${row.peer_multiple.toFixed(3)}× · ${row.peer_count} ${row.peer_count === 1 ? "peer" : "peers"}`],
      ["Growth factor", factor(row.growth_factor)],
      ["Maturity factor", factor(row.maturity_factor)],
    ].forEach(([label, value]) => {
      const item = make("div", "factor");
      item.append(make("span", "", label), make("strong", "", value));
      factors.append(item);
    });
    document.getElementById("range-low").textContent = dollars(row.range_low_usd);
    document.getElementById("range-high").textContent = dollars(row.range_high_usd);
    const scale = Math.max(row.range_low_usd, row.range_high_usd, row.implied_value_usd, 1);
    const left = Math.min(100, row.range_low_usd / scale * 100);
    const right = Math.min(100, row.range_high_usd / scale * 100);
    const marker = Math.min(100, row.implied_value_usd / scale * 100);
    document.getElementById("range-fill").style.left = `${left}%`;
    document.getElementById("range-fill").style.width = `${Math.max(1.5, right - left)}%`;
    document.getElementById("range-marker").style.left = `${marker}%`;
    const steps = document.getElementById("farm-steps");
    steps.replaceChildren();
    row.farm_steps.forEach((step) => steps.append(make("li", "", step)));
    elements.detail.hidden = false;
    elements.detail.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function syncHash() {
    const slug = window.location.hash.slice(1);
    if (slug) openDetail(slug);
    else elements.detail.hidden = true;
  }
  window.addEventListener("hashchange", syncHash);
  document.getElementById("close-detail").addEventListener("click", () => {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    syncHash();
  });

  data.live.slice(0, 12).forEach((peer) => {
    const card = make("article", "live-card");
    const top = make("div", "live-card-top");
    top.append(make("strong", "", peer.name), make("b", "", dollars(peer.mcap_usd)));
    card.append(top, make("span", "", `${peer.category} · TVL ${compact(peer.tvl_usd)} · ${peer.chains.slice(0, 2).join(", ") || "No chain listed"}`));
    elements.live.append(card);
  });

  renderRows();
  syncHash();
}());
