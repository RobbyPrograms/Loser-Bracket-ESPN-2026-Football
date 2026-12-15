const board = document.querySelector("#board");
const seedsEl = document.querySelector("#seeds");
const authEl = document.querySelector("#auth");
const statusEl = document.querySelector("#status");
const champEl = document.querySelector("#champ");
const kicker = document.querySelector("#kicker");
const espnLink = document.querySelector("#espn-link");
const liveRegion = document.querySelector("#live");
const lines = document.querySelector("#lines");

let lastKey = "";
let lastScores = "";
let latest = null;
let timer = 0;

refresh();
setInterval(paintAge, 5000);
window.addEventListener("resize", drawLines);
document.fonts?.ready.then(drawLines);

async function refresh(manual) {
  try {
    const response = await fetch(manual ? "/api/bracket?refresh=1" : "/api/bracket", { cache: "no-store" });
    const payload = await response.json();
    render(payload);
    schedule(payload.pollMs || 30000);
  } catch {
    schedule(15000);
  }
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => refresh(false), ms);
}

function render(payload) {
  latest = payload;
  kicker.textContent = payload.league?.name || "Fellas League";
  if (payload.league?.url) espnLink.href = payload.league.url;
  paintLede(payload);
  paintStatus(payload);
  paintChamp(payload);
  paintAuth(payload);
  paintLineups(payload);

  const key = structureKey(payload);
  if (key !== lastKey) {
    lastKey = key;
    paintSeeds(payload);
    paintBoard(payload);
    requestAnimationFrame(drawLines);
  } else {
    patch(payload);
  }
  announce(payload);
}

function paintLede(payload) {
  const week = payload.rounds?.[0]?.weeks?.[0] ?? 15;
  const bye = (payload.seeds || []).filter((team) => team.seed >= 5).map((team) => team.name);
  const names = bye.length === 2 ? `${bye[0]} and ${bye[1]}` : "The two worst teams";
  document.querySelector(".lede").textContent = `Win and you're safe. ${names} skip week ${week}. The lower score each week drops toward last place.`;
}

function paintStatus(payload) {
  statusEl.replaceChildren();
  const live = payload.rounds?.some((round) => round.state === "live");
  const pill = el("div", { class: live ? "pill live" : "pill" });
  if (live) pill.append(el("span", { class: "dot" }));
  pill.append(document.createTextNode(statusLabel(payload)));
  statusEl.append(pill, el("p", { class: "age", id: "age" }, ageText(payload)));
}

function statusLabel(payload) {
  if (payload.lastPlace) return "Final";
  if (payload.rounds?.some((round) => round.state === "live")) return "Live";
  if (payload.needsAuth) return "Waiting on ESPN";
  if (payload.stale) return "Last update";
  if (payload.connected) return "Synced with ESPN";
  return "Waiting on ESPN";
}

function paintAge() {
  const node = document.querySelector("#age");
  if (node && latest) node.textContent = ageText(latest);
}

function ageText(payload) {
  if (!payload.updatedAt || payload.preview) return payload.preview ? "Scores connect when ESPN does" : "";
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(payload.updatedAt)) / 1000));
  if (seconds < 10) return "Updated just now";
  if (seconds < 60) return `Updated ${seconds}s ago`;
  return `Updated ${Math.round(seconds / 60)}m ago`;
}

function paintChamp(payload) {
  champEl.replaceChildren();
  if (!payload.lastPlace) {
    champEl.hidden = true;
    return;
  }
  champEl.hidden = false;
  champEl.append(el("p", {}, "Last place"), el("h2", {}, payload.lastPlace.name));
}

function paintAuth(payload) {
  if (!payload.needsAuth) {
    authEl.hidden = true;
    authEl.replaceChildren();
    return;
  }
  authEl.hidden = false;
  if (authEl.dataset.ready === "yes") {
    const error = authEl.querySelector(".form-error");
    if (payload.message) {
      if (error) error.textContent = payload.message;
      else authEl.append(el("p", { class: "form-error" }, payload.message));
    }
    return;
  }
  authEl.dataset.ready = "yes";
  const form = el("form", {}, [
    field("espn_s2", "espn_s2", "password"),
    field("SWID", "swid", "text"),
    el("div", { class: "actions" }, [
      el("button", { type: "submit" }, "Connect"),
      el("button", { type: "button", class: "ghost", id: "check" }, "Check again"),
    ]),
  ]);
  form.addEventListener("submit", connect);
  authEl.replaceChildren(
    el("h2", {}, "ESPN is keeping this league private"),
    el("p", {}, "The matchups are set. Scores show up after the league can be read, on the same feed the ESPN app uses."),
    el("ol", {}, [
      el("li", {}, "Make the league viewable: League, Settings, Basic Settings, then turn on “Make league viewable to public.” That does not let anyone join."),
      el("li", {}, "Or paste espn_s2 and SWID from a browser where you are logged into ESPN. On fantasy.espn.com, open DevTools, Application, Cookies. They stay in a local .env file on this computer."),
    ]),
    form,
  );
  authEl.querySelector("#check").addEventListener("click", () => refresh(true));
  if (payload.message) authEl.append(el("p", { class: "form-error" }, payload.message));
}

function field(label, name, type) {
  return el("label", { class: "field" }, [
    el("span", {}, label),
    el("input", { name, type, autocomplete: "off", spellcheck: "false", required: "true" }),
  ]);
}

async function connect(event) {
  event.preventDefault();
  const submit = event.target.querySelector("button[type=submit]");
  submit.disabled = true;
  submit.textContent = "Checking";
  const data = new FormData(event.target);
  try {
    const response = await fetch("/api/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ espnS2: data.get("espnS2"), swid: data.get("swid") }),
    });
    const payload = await response.json();
    if (payload.connected) authEl.dataset.ready = "";
    render(payload);
  } catch {
    const error = authEl.querySelector(".form-error") || authEl.appendChild(el("p", { class: "form-error" }));
    error.textContent = "Could not reach the bracket server.";
  } finally {
    if (submit.isConnected) {
      submit.disabled = false;
      submit.textContent = "Connect";
    }
  }
}

function paintLineups(payload) {
  const section = document.querySelector("#lineups");
  const groups = lineupGroups(payload);
  if (!groups.length) {
    section.hidden = true;
    section.replaceChildren();
    section.dataset.key = "";
    return;
  }
  section.hidden = false;
  const key = JSON.stringify(groups.map((group) => [group.round.id, group.game.id, rosterKey(group.game.lineupA), rosterKey(group.game.lineupB)]));
  if (section.dataset.key === key) {
    patchLineupPoints(groups);
    return;
  }
  section.dataset.key = key;
  const round = groups[0].round;
  section.replaceChildren(
    el("header", {}, [
      el("p", {}, "Starting lineups"),
      el("h2", {}, weekTitle(round.weeks)),
      el("span", {}, lineupBlurb(round.state)),
    ]),
    el("div", { class: "lineup-board" }, groups.map((group) => lineupPair(group))),
  );
}

function lineupGroups(payload) {
  const groups = [];
  for (const round of payload.rounds || []) {
    for (const game of round.games || []) {
      if (game.lineupA?.length || game.lineupB?.length) groups.push({ round, game });
    }
  }
  return groups;
}

function rosterKey(players) {
  return (players || []).map((player) => [player.id, player.slot, player.bench, player.injury]);
}

function lineupBlurb(state) {
  if (state === "live") return "Points move when ESPN updates them.";
  if (state === "final") return "Final player points.";
  return "Points stay blank until the first game kicks off.";
}

function lineupPair(group) {
  return el("div", { class: "lineup-pair" }, [
    lineupCard(group.game, "a", group.round.state),
    lineupCard(group.game, "b", group.round.state),
  ]);
}

function lineupCard(game, which, state) {
  const team = game[which];
  const opponent = game[which === "a" ? "b" : "a"];
  const players = (which === "a" ? game.lineupA : game.lineupB) || [];
  const starters = players.filter((player) => !player.bench);
  const bench = players.filter((player) => player.bench);
  const card = el("article", { class: "lineup-card" }, [
    el("h3", {}, [team.name, el("span", {}, opponent?.name ? `vs ${opponent.name}` : "")]),
    el("div", { class: "starters" }, starters.map((player) => playerRow(player, state))),
  ]);
  if (bench.length) {
    const list = el("div", {}, bench.map((player) => playerRow(player, state)));
    card.append(el("details", { class: "bench" }, [el("summary", {}, `Bench · ${bench.length}`), list]));
  }
  return card;
}

function playerRow(player, state) {
  const waiting = state === "live" && !player.locked && !(player.points > 0);
  const row = el("div", { class: waiting ? "player is-waiting" : "player", "data-player": String(player.id) });
  const who = el("span", { class: "who" }, player.name);
  if (player.injury) who.append(el("small", { class: "inj" }, player.injury));
  row.append(el("span", { class: "slot" }, player.slot), who, el("span", { class: "pts" }, formatPoints(player.points)));
  return row;
}

function patchLineupPoints(groups) {
  for (const group of groups) {
    for (const which of ["a", "b"]) {
      const players = which === "a" ? group.game.lineupA : group.game.lineupB;
      for (const player of players || []) {
        const row = document.querySelector(`[data-player="${player.id}"]`);
        const pts = row?.querySelector(".pts");
        if (pts) pts.textContent = formatPoints(player.points);
        if (row) row.className = group.round.state === "live" && !player.locked && !(player.points > 0) ? "player is-waiting" : "player";
      }
    }
  }
}

function paintSeeds(payload) {
  seedsEl.replaceChildren(
    ...(payload.seeds || []).map((team) => {
      const card = el("article", { class: "seed-card" }, [
        el("span", { class: "num" }, `Seed ${team.seed}`),
        el("strong", {}, team.name),
      ]);
      if (team.seed >= 5) card.append(el("span", { class: "tag" }, "Bye"));
      return card;
    }),
  );
}

function paintBoard(payload) {
  board.replaceChildren(
    ...(payload.rounds || []).map((round) => {
      const header = el("header", {}, [
        el("p", {}, round.name),
        el("h2", {}, weekTitle(round.weeks)),
        el("span", { class: round.state === "live" ? "live" : "" }, round.startsLabel || stateWord(round.state)),
      ]);
      const games = el(
        "div",
        { class: "games" },
        round.games.map((game) => gameCard(game)),
      );
      return el("section", { class: "round" }, [header, games]);
    }),
  );
}

function gameCard(game) {
  const card = el("article", { class: "game", "data-game": game.id });
  if (game.advancesTo) card.dataset.advances = game.advancesTo;
  card.append(teamRow(game, "a"), teamRow(game, "b"));
  const note = seedNote(game);
  if (note) card.append(el("p", { class: "note" }, note));
  return card;
}

function teamRow(game, which) {
  const team = game[which];
  const score = which === "a" ? game.scoreA : game.scoreB;
  const row = el("div", { class: rowClass(game, team), "data-side": which });
  row.append(
    el("span", { class: "seed" }, team.seed ? String(team.seed) : ""),
    mark(team),
    el("span", { class: "meta" }, [el("span", { class: "name" }, team.name), el("span", { class: "sub" }, subtitle(team, game))]),
    el("span", { class: "score" }, formatPoints(score)),
  );
  return row;
}

function patch(payload) {
  for (const round of payload.rounds || []) {
    const section = [...board.querySelectorAll(".round")].find((node) => node.querySelector("header p")?.textContent === round.name);
    const label = section?.querySelector("header span");
    if (label) {
      label.textContent = round.startsLabel || stateWord(round.state);
      label.className = round.state === "live" ? "live" : "";
    }
    for (const game of round.games) {
      const card = board.querySelector(`[data-game="${game.id}"]`);
      if (!card) continue;
      paintRow(card, game, "a");
      paintRow(card, game, "b");
      const note = seedNote(game);
      const existing = card.querySelector(".note");
      if (note && existing) existing.textContent = note;
      else if (note) card.append(el("p", { class: "note" }, note));
      else existing?.remove();
    }
  }
  drawLines();
}

function paintRow(card, game, which) {
  const row = card.querySelector(`[data-side="${which}"]`);
  const team = game[which];
  row.className = rowClass(game, team);
  row.querySelector(".score").textContent = formatPoints(which === "a" ? game.scoreA : game.scoreB);
  const sub = row.querySelector(".sub");
  if (sub) sub.textContent = subtitle(team, game);
}

function rowClass(game, team) {
  const classes = ["team"];
  if (team.tbd) classes.push("is-tbd");
  if (game.safeId && team.id === game.safeId) classes.push("is-safe");
  if (game.continuesId && team.id === game.continuesId) classes.push("is-drops");
  if (game.leaderId && team.id === game.leaderId) classes.push("is-ahead");
  return classes.join(" ");
}

function seedNote(game) {
  if (game.state === "live" && game.leaderId) {
    const leader = game.leaderId === game.a.id ? game.a : game.b;
    return `${leader.name} is safe if this score holds`;
  }
  if (game.decidedBy !== "seed" || !game.safeId) return "";
  const safe = game.safeId === game.a.id ? game.a : game.b;
  return `${safe.name} is safe on the tie`;
}

function subtitle(team, game) {
  if (game?.safeId && team.id === game.safeId) return "Safe";
  if (game?.continuesId && team.id === game.continuesId) return game.advancesTo ? "Still in" : "Last";
  if (team.detail) return team.detail;
  if (team.wins == null) return "";
  return team.ties ? `${team.wins}–${team.losses}–${team.ties}` : `${team.wins}–${team.losses}`;
}

function mark(team) {
  const node = el("span", { class: "mark", style: `--ink:${ink(team.name)}` }, initials(team.name));
  if (team.logo) {
    const img = el("img", { alt: "", src: team.logo });
    img.addEventListener("error", () => img.remove());
    node.append(img);
  }
  return node;
}

function initials(name) {
  const skip = new Set(["of", "a", "on", "the"]);
  const words = String(name || "")
    .replace(/['’]/g, "")
    .split(/\s+/)
    .filter((word) => word && !skip.has(word.toLowerCase()));
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

function ink(name) {
  const colors = ["#e4b86a", "#f4efe6", "#e08a5d", "#9db8a0", "#d7c4a3", "#e09a9a"];
  let hash = 0;
  for (const char of String(name || "")) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return colors[hash % colors.length];
}

function formatPoints(value) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  const rounded = Math.round(Number(value) * 100) / 100;
  const text = rounded.toFixed(2);
  return text.endsWith("0") ? rounded.toFixed(1) : text;
}

function weekTitle(weeks) {
  if (!weeks?.length) return "Week";
  if (weeks.length === 1) return `Week ${weeks[0]}`;
  return `Weeks ${weeks[0]}–${weeks[weeks.length - 1]}`;
}

function stateWord(state) {
  if (state === "final") return "Final";
  if (state === "live") return "Live";
  return "Not started";
}

function structureKey(payload) {
  return JSON.stringify({
    auth: payload.needsAuth,
    league: payload.league?.name,
    champ: payload.lastPlace?.id || null,
    seeds: (payload.seeds || []).map((team) => [team.seed, team.id, team.name]),
    games: (payload.rounds || []).map((round) =>
      round.games.map((game) => [game.id, game.a.id, game.a.name, game.a.detail, game.b.id, game.b.name, game.b.detail]),
    ),
  });
}

function announce(payload) {
  const scores = JSON.stringify(
    (payload.rounds || []).map((round) => round.games.map((game) => [game.scoreA, game.scoreB, game.continuesId, game.safeId])),
  );
  if (lastScores && scores !== lastScores && payload.connected) {
    liveRegion.textContent = payload.lastPlace ? `${payload.lastPlace.name} is in last place.` : "Scores updated from ESPN.";
  }
  lastScores = scores;
}

function drawLines() {
  lines.replaceChildren();
  const wrap = document.querySelector(".board-wrap");
  if (!wrap || window.innerWidth < 860) return;
  const wrapBox = wrap.getBoundingClientRect();
  lines.setAttribute("width", String(wrap.clientWidth));
  lines.setAttribute("height", String(wrap.clientHeight));
  for (const game of board.querySelectorAll("[data-advances]")) {
    const target = board.querySelector(`[data-game="${game.dataset.advances}"]`);
    if (!target) continue;
    const from = game.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const x1 = from.right - wrapBox.left;
    const y1 = from.top - wrapBox.top + from.height / 2;
    const x2 = to.left - wrapBox.left;
    const y2 = to.top - wrapBox.top + to.height / 2;
    const mid = x1 + (x2 - x1) / 2;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", `M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#e4b86a");
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-linejoin", "round");
    lines.append(path);
  }
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null) continue;
    if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}
