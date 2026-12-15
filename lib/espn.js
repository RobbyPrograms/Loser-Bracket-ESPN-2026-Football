import { DEFAULT_ROUNDS } from "./preview.js";

const BENCH_SLOTS = new Set([20, 21, 24]);

export class EspnError extends Error {
  constructor(message, { status = 0, code = "network" } = {}) {
    super(message);
    this.name = "EspnError";
    this.status = status;
    this.code = code;
  }
}

export async function fetchLeague({ leagueId, season, espnS2, swid }) {
  const views = ["mTeam", "mSettings", "mStatus", "mStandings", "mMatchup"];
  const params = views.map((view) => `view=${view}`).join("&");
  const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leagues/${leagueId}?${params}`;
  const headers = {
    Accept: "application/json",
    "User-Agent": "Mozilla/5.0 FellasLosersBracket",
  };
  if (espnS2 && swid) headers.Cookie = `espn_s2=${espnS2}; SWID=${swid}`;

  let response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  } catch (error) {
    throw new EspnError("ESPN did not answer.", { code: "network" });
  }

  if (response.status === 401 || response.status === 403) {
    throw new EspnError("ESPN is keeping this league private.", { status: response.status, code: "auth" });
  }
  if (response.status === 404) {
    throw new EspnError(`No ${season} football league found for that id.`, { status: 404, code: "notfound" });
  }
  if (!response.ok) {
    throw new EspnError(`ESPN returned ${response.status}.`, { status: response.status, code: "network" });
  }

  const body = await response.json();
  if (body?.details?.some((detail) => detail.type === "AUTH_LEAGUE_NOT_VISIBLE")) {
    throw new EspnError("ESPN is keeping this league private.", { status: 401, code: "auth" });
  }
  return body;
}

export function normalizeLeague(raw) {
  const settings = raw?.settings || {};
  const scheduleSettings = settings.scheduleSettings || {};
  const teams = (raw?.teams || []).map(normalizeTeam);
  const playoffTeamCount = Number(scheduleSettings.playoffTeamCount) || 6;
  const losers = pickLosers(teams, playoffTeamCount);
  const rounds = playoffRounds(scheduleSettings, raw?.schedule || [], teams);

  return {
    name: settings.name || "Fellas League",
    status: {
      currentMatchupPeriod: Number(raw?.status?.currentMatchupPeriod) || 0,
      latestScoringPeriod: Number(raw?.scoringPeriodId || raw?.status?.latestScoringPeriod) || 0,
      finalScoringPeriod: Number(raw?.status?.finalScoringPeriod) || 0,
    },
    playoffTeamCount,
    losers,
    rounds,
    schedule: raw?.schedule || [],
    matchupPeriods: scheduleSettings.matchupPeriods || {},
  };
}

export function scoreForTeam(team, week, schedule, matchupPeriods, roundState) {
  if (roundState === "upcoming") return null;

  const spot = findSide(team.id, week, schedule, matchupPeriods);
  const fromMatchup = spot && spot.singleWeek ? actualScore(spot.side) : null;
  const fromPeriod = readPeriodPoints(team.pointsByScoringPeriod, week);
  const fromLineup = spot?.singleWeek ? starterTotal(spot.side) : null;

  if (roundState === "final") {
    if (fromPeriod != null) return fromPeriod;
    if (fromMatchup != null) return fromMatchup;
    if (fromLineup != null) return fromLineup;
    return 0;
  }

  // Live week. The lineup sum matches the ESPN app. A "live" total that
  // merely copies the projection is ignored inside actualScore.
  if (fromLineup != null && (fromLineup > 0 || !(fromMatchup > 0))) return fromLineup;
  if (fromMatchup != null) return fromMatchup;
  if (fromPeriod != null) return fromPeriod;
  return 0;
}

export function pickLosers(teams, playoffTeamCount) {
  const ranked = [...teams].sort(byStanding);
  const clinched = ranked.filter(
    (team) => team.playoffSeed >= 1 && team.playoffSeed <= playoffTeamCount,
  );
  const field =
    clinched.length >= playoffTeamCount
      ? ranked.filter((team) => team.playoffSeed < 1 || team.playoffSeed > playoffTeamCount)
      : ranked.slice(playoffTeamCount);

  return field.sort(byStanding).slice(0, Math.max(0, teams.length - playoffTeamCount));
}

export function playoffRounds(scheduleSettings, schedule, teams) {
  const periods = scheduleSettings?.matchupPeriods || {};
  const playoffIds = new Set();
  for (const game of schedule || []) {
    const tier = game?.playoffTierType;
    if (tier && tier !== "NONE") playoffIds.add(Number(game.matchupPeriodId));
  }

  const ids = [...playoffIds].sort((a, b) => a - b).slice(0, 3);
  if (ids.length === 3) {
    return ids.map((id, index) => ({
      id: DEFAULT_ROUNDS[index].id,
      name: DEFAULT_ROUNDS[index].name,
      matchupPeriodId: id,
      weeks: scoringWeeks(periods, id),
    }));
  }

  return DEFAULT_ROUNDS.map((round) => ({ ...round, weeks: [...round.weeks] }));
}

function scoringWeeks(periods, matchupPeriodId) {
  const list = periods[String(matchupPeriodId)] || periods[matchupPeriodId] || [matchupPeriodId];
  const weeks = list.map(Number).filter((week) => Number.isFinite(week));
  return weeks.length ? weeks : [matchupPeriodId];
}

function normalizeTeam(team) {
  const overall = team?.record?.overall || {};
  return {
    id: team.id,
    name: String(team.name || team.abbrev || `Team ${team.id}`).replace(/\s+/g, " ").trim(),
    abbrev: team.abbrev || "",
    logo: typeof team.logo === "string" && team.logo.startsWith("http") ? team.logo : null,
    wins: Number(overall.wins) || 0,
    losses: Number(overall.losses) || 0,
    ties: Number(overall.ties) || 0,
    pointsFor: Number(overall.pointsFor) || 0,
    playoffSeed: Number(team.playoffSeed) || 0,
    rankCalculatedFinal: Number(team.rankCalculatedFinal) || 0,
    pointsByScoringPeriod: team.pointsByScoringPeriod || {},
  };
}

const KNOWN_ORDER = [
  "pubi pluckers",
  "livin on a prayer",
  "cheeks",
  "taste of a long night",
  "jamar jackson",
  "buddy's brilliant team",
];

function byStanding(a, b) {
  const rankA = standingRank(a);
  const rankB = standingRank(b);
  if (rankA !== rankB) return rankA - rankB;
  if (b.wins !== a.wins) return b.wins - a.wins;
  if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
  const knownA = KNOWN_ORDER.indexOf(normalizeName(a.name));
  const knownB = KNOWN_ORDER.indexOf(normalizeName(b.name));
  if (knownA !== -1 && knownB !== -1 && knownA !== knownB) return knownA - knownB;
  return String(a.name).localeCompare(String(b.name));
}

function standingRank(team) {
  if (team.rankCalculatedFinal) return team.rankCalculatedFinal;
  if (team.playoffSeed > 0) return team.playoffSeed;
  return 99;
}

function normalizeName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function readPeriodPoints(map, week) {
  if (!map) return null;
  const value = map[week] ?? map[String(week)];
  return value == null ? null : Number(value);
}

function findSide(teamId, week, schedule, matchupPeriods) {
  for (const game of schedule || []) {
    const weeks = scoringWeeks(matchupPeriods, game.matchupPeriodId);
    if (!weeks.includes(Number(week))) continue;
    const side = sideFor(game, teamId);
    if (!side) continue;
    return { side, singleWeek: weeks.length === 1 };
  }
  return null;
}

function sideFor(game, teamId) {
  if (game?.home?.teamId === teamId) return game.home;
  if (game?.away?.teamId === teamId) return game.away;
  return null;
}

function actualScore(side) {
  if (!side) return null;
  const actual = numberOrNull(side.totalPoints);
  const live = numberOrNull(side.totalPointsLive);
  const projected = numberOrNull(side.totalProjectedPointsLive);

  if (
    live != null &&
    projected != null &&
    Math.abs(live - projected) < 0.011 &&
    actual != null &&
    Math.abs(actual - live) > 0.05
  ) {
    return actual;
  }
  if (live != null) return live;
  return actual;
}

const SLOT_LABEL = {
  0: "QB",
  2: "RB",
  3: "RB/WR",
  4: "WR",
  5: "WR/TE",
  6: "TE",
  16: "D/ST",
  17: "K",
  20: "BE",
  21: "IR",
  23: "FLEX",
  24: "ER",
};

const SLOT_ORDER = {
  0: 0,
  2: 1,
  4: 2,
  6: 3,
  23: 4,
  5: 5,
  3: 6,
  16: 7,
  17: 8,
  20: 20,
  21: 21,
  24: 22,
};

const INJURY_LABEL = {
  QUESTIONABLE: "Q",
  DOUBTFUL: "D",
  OUT: "OUT",
  INJURY_RESERVE: "IR",
  SUSPENSION: "SUS",
  PROBABLE: "P",
};

export function lineupForTeam(teamId, week, schedule, matchupPeriods) {
  const spot = findSide(teamId, week, schedule, matchupPeriods);
  if (!spot?.singleWeek) return [];
  const entries =
    spot.side?.rosterForCurrentScoringPeriod?.entries ||
    spot.side?.rosterForMatchupPeriod?.entries ||
    [];
  const players = [];
  for (const entry of entries) {
    const player = entry?.playerPoolEntry?.player;
    const name = player?.fullName;
    if (!name) continue;
    const slotId = entry.lineupSlotId;
    const points = numberOrNull(entry.playerPoolEntry?.appliedStatTotal ?? entry.playerPoints?.appliedTotal);
    players.push({
      id: entry.playerId ?? player.id ?? name,
      name,
      slot: SLOT_LABEL[slotId] || "SLOT",
      bench: BENCH_SLOTS.has(slotId),
      points,
      locked: Boolean(entry.playerPoolEntry?.lineupLocked),
      injury: INJURY_LABEL[entry.injuryStatus] || null,
      order: SLOT_ORDER[slotId] ?? 10,
      index: players.length,
    });
  }
  return players
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ order, index, ...player }) => player);
}

function starterTotal(side) {
  const entries =
    side?.rosterForCurrentScoringPeriod?.entries ||
    side?.rosterForMatchupPeriod?.entries ||
    [];
  if (!entries.length) return null;
  let total = 0;
  let starters = 0;
  for (const entry of entries) {
    if (BENCH_SLOTS.has(entry.lineupSlotId)) continue;
    const points = entry?.playerPoolEntry?.appliedStatTotal;
    if (points == null) continue;
    total += Number(points);
    starters += 1;
  }
  if (!starters) return null;
  return Math.round(total * 100) / 100;
}

function numberOrNull(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
