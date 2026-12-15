import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBracket } from "./lib/bracket.js";
import { EspnError, fetchLeague, lineupForTeam, normalizeLeague, scoreForTeam } from "./lib/espn.js";
import { DEFAULT_ROUNDS, LEAGUE_ID, LEAGUE_NAME, PREVIEW_TEAMS, SEASON } from "./lib/preview.js";
import {
  classifyScoringWeek,
  combineRoundState,
  earliestKickoff,
  fetchNflWeek,
  formatKickoff,
  weekTitle,
} from "./lib/weeks.js";

const root = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(root, ".env"));

const leagueId = process.env.LEAGUE_ID || LEAGUE_ID;
const season = Number(process.env.SEASON || SEASON);
const port = Number(process.env.PORT || 4173);
const dataDir = path.join(root, "data");
const seedsPath = path.join(dataDir, "seeds.json");
const lastGoodPath = path.join(dataDir, "last-good.json");
const standingsUrl = `https://fantasy.espn.com/football/league/standings?leagueId=${leagueId}`;

const auth = {
  espnS2: process.env.ESPN_S2 || "",
  swid: process.env.SWID || "",
};

let cache = null;
let inflight = null;
const nflCache = new Map();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === "GET" && url.pathname === "/api/bracket") {
      const payload = await loadBracket({ bust: url.searchParams.has("refresh") });
      return send(res, 200, payload);
    }
    if (req.method === "POST" && url.pathname === "/api/connect") {
      const body = await readBody(req);
      const espnS2 = cleanSecret(body.espnS2, "espn_s2");
      const swid = cleanSwid(body.swid);
      if (espnS2.length < 20 || !swid.includes("-")) {
        const payload = await loadBracket({ bust: false });
        payload.message = "Paste the full espn_s2 value and the SWID, including the braces.";
        return send(res, 400, payload);
      }
      auth.espnS2 = espnS2;
      auth.swid = swid;
      writeEnv({ ESPN_S2: espnS2, SWID: swid });
      cache = null;
      const payload = await loadBracket({ bust: true });
      return send(res, payload.connected ? 200 : 401, payload);
    }
    if (req.method === "GET") return sendFile(res, url.pathname);
    send(res, 405, { message: "That request is not supported." });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Request failed");
    send(res, 500, { message: "The bracket server hit a problem." });
  }
});

const ranDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ranDirectly) {
  server.listen(port, "127.0.0.1", () => {
    console.log(`Losers bracket at http://127.0.0.1:${port}`);
  });
}

async function loadBracket({ bust }) {
  if (!bust && cache && Date.now() - cache.at < cacheTtl(cache.payload)) return cache.payload;
  if (!bust && inflight) return inflight;
  const run = buildPayload().finally(() => {
    if (inflight === run) inflight = null;
  });
  inflight = run;
  const payload = await run;
  cache = { at: Date.now(), payload };
  return payload;
}

async function buildPayload() {
  const hasCookies = Boolean(auth.espnS2 && auth.swid);
  try {
    const raw = await fetchLeague({
      leagueId,
      season,
      espnS2: auth.espnS2,
      swid: auth.swid,
    });
    const league = normalizeLeague(raw);
    const events = await loadEvents(league.rounds);
    const rounds = describeRounds(league.rounds, league.status, events);
    const firstWeek = rounds[0].weeks[0];
    const seeds = lockSeeds(league.losers, league.status.finalScoringPeriod >= firstWeek - 1);
    const points = pointsFor(league, rounds);
    const bracket = buildBracket({ seeds, rounds, points });
    attachLineups(bracket, league, rounds);
    const payload = envelope({
      connected: true,
      needsAuth: false,
      preview: false,
      leagueName: league.name,
      message: null,
      bracket,
      rounds,
    });
    writeJson(lastGoodPath, payload);
    return payload;
  } catch (error) {
    const last = readJson(lastGoodPath);
    if (error instanceof EspnError && error.code === "auth") {
      if (last?.connected) {
        return {
          ...last,
          needsAuth: true,
          stale: true,
          message: "ESPN stopped accepting the login. The scores below are the last ones received.",
        };
      }
      return previewPayload(
        hasCookies
          ? "ESPN didn't accept those cookies. Copy espn_s2 and SWID again from a browser where you're logged in."
          : null,
      );
    }
    if (last?.connected) {
      return {
        ...last,
        stale: true,
        message: "ESPN didn't answer. Showing the last update.",
      };
    }
    const reason = error instanceof EspnError ? error.message : "ESPN didn't answer.";
    return previewPayload(reason);
  }
}

async function previewPayload(message) {
  const events = await loadEvents(DEFAULT_ROUNDS);
  const rounds = describeRounds(DEFAULT_ROUNDS, {}, events);
  const seeds = PREVIEW_TEAMS.map((team, index) => ({ ...team, seed: index + 1 }));
  const bracket = buildBracket({ seeds, rounds, points: {} });
  return envelope({
    connected: false,
    needsAuth: true,
    preview: true,
    leagueName: LEAGUE_NAME,
    message,
    bracket,
    rounds,
  });
}

function envelope({ connected, needsAuth, preview, leagueName, message, bracket, rounds }) {
  const live = rounds.some((round) => round.state === "live");
  return {
    connected,
    needsAuth,
    preview,
    stale: false,
    message,
    pollMs: !connected ? 30000 : live ? 15000 : 60000,
    updatedAt: new Date().toISOString(),
    league: {
      id: leagueId,
      name: leagueName,
      season,
      url: standingsUrl,
    },
    seeds: bracket.seeds,
    rounds: bracket.rounds,
    lastPlace: bracket.lastPlace ?? null,
  };
}

function describeRounds(rounds, status, eventsByWeek) {
  return rounds.map((round) => {
    const weekStates = round.weeks.map((week) =>
      classifyScoringWeek({
        week,
        fantasy: status,
        events: eventsByWeek[week] || [],
      }),
    );
    const state = combineRoundState(weekStates);
    const kickoff = earliestKickoff(eventsByWeek[round.weeks[0]] || []);
    return {
      ...round,
      state,
      weekStates: Object.fromEntries(round.weeks.map((week, index) => [week, weekStates[index]])),
      startsAt: kickoff,
      startsLabel: state === "live" ? "Live" : state === "final" ? "Final" : formatKickoff(kickoff),
      title: weekTitle(round.weeks),
    };
  });
}

function attachLineups(bracket, league, rounds) {
  bracket.rounds.forEach((round, index) => {
    const meta = rounds[index];
    const week = meta.weeks[0];
    for (const game of round.games) {
      game.lineupA = playersFor(game.a, week, meta.state, league);
      game.lineupB = playersFor(game.b, week, meta.state, league);
    }
  });
}

function playersFor(side, week, state, league) {
  if (!side?.id || side.tbd) return [];
  return lineupForTeam(side.id, week, league.schedule, league.matchupPeriods).map((player) => ({
    ...player,
    points: state === "upcoming" ? null : player.points,
  }));
}

function pointsFor(league, rounds) {
  const points = {};
  for (const team of league.losers) {
    points[team.id] = {};
    for (const round of rounds) {
      for (const week of round.weeks) {
        const weekState = round.weekStates[week];
        if (weekState === "upcoming") continue;
        points[team.id][week] = scoreForTeam(
          team,
          week,
          league.schedule,
          league.matchupPeriods,
          weekState,
        );
      }
    }
  }
  return points;
}

async function loadEvents(rounds) {
  const weeks = [...new Set(rounds.flatMap((round) => round.weeks))];
  const entries = await Promise.all(
    weeks.map(async (week) => {
      const hit = nflCache.get(week);
      if (hit && Date.now() - hit.at < 60000) return [week, hit.events];
      try {
        const events = await fetchNflWeek(season, week);
        nflCache.set(week, { at: Date.now(), events });
        return [week, events];
      } catch {
        return [week, hit?.events || []];
      }
    }),
  );
  return Object.fromEntries(entries);
}

function lockSeeds(losers, regularSeasonOver) {
  const seeded = losers.map((team, index) => ({ ...team, seed: index + 1 }));
  if (!regularSeasonOver || seeded.some((team) => typeof team.id !== "number")) return seeded;
  const locked = readJson(seedsPath);
  if (
    locked?.teams?.length === seeded.length &&
    locked.teams.every((team) => seeded.some((row) => row.id === team.id))
  ) {
    const byId = new Map(seeded.map((team) => [team.id, team]));
    return locked.teams.map((team) => ({ ...byId.get(team.id), seed: team.seed }));
  }
  writeJson(seedsPath, {
    lockedAt: new Date().toISOString(),
    teams: seeded.map((team) => ({ id: team.id, name: team.name, seed: team.seed })),
  });
  return seeded;
}

function cacheTtl(payload) {
  if (!payload?.connected) return 5000;
  if (payload.rounds?.some((round) => round.state === "live")) return 12000;
  return 45000;
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}

function sendFile(res, urlPath) {
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const file = path.normalize(path.join(root, "public", rel));
  const fromPublic = path.relative(path.join(root, "public"), file);
  if (fromPublic.startsWith("..") || path.isAbsolute(fromPublic)) {
    return send(res, 404, { message: "Not found." });
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return send(res, 404, { message: "Not found." });
  }
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
  res.writeHead(200, {
    "Content-Type": types[path.extname(file)] || "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  fs.createReadStream(file).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 8000) {
        reject(new Error("Request body is too large."));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("The request body was not valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

function cleanSecret(value, name) {
  let next = String(value || "").trim();
  next = next.replace(new RegExp(`^${name}=`, "i"), "").trim();
  if ((next.startsWith('"') && next.endsWith('"')) || (next.startsWith("'") && next.endsWith("'"))) {
    next = next.slice(1, -1);
  }
  return next;
}

function cleanSwid(value) {
  let next = cleanSecret(value, "SWID");
  if (next && !next.startsWith("{") && /^[0-9a-f-]{8,}$/i.test(next)) next = `{${next}}`;
  return next;
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index === -1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

function writeEnv(updates) {
  const file = path.join(root, ".env");
  const map = new Map();
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line || line.trim().startsWith("#")) continue;
      const index = line.indexOf("=");
      if (index === -1) continue;
      map.set(line.slice(0, index).trim(), line.slice(index + 1));
    }
  }
  map.set("LEAGUE_ID", leagueId);
  map.set("SEASON", String(season));
  for (const [key, value] of Object.entries(updates)) map.set(key, value);
  const body = [...map.entries()].map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
  fs.writeFileSync(file, body);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  } catch {
    // Vercel’s copy of the app cannot save files. The response still goes out.
  }
}

export async function getBracket() {
  return loadBracket({ bust: false });
}
