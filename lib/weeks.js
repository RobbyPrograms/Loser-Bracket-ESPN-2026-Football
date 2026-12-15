// A fantasy week is one NFL scoring period. Week 14 just ended.
// This league played 14 games, so the bracket starts week 15 (Thursday night),
// then week 16, then week 17. Week 18 is left out.

export function classifyScoringWeek({ week, fantasy = {}, events = [], now = Date.now() }) {
  // finalScoringPeriod is the last week ESPN will score (often 17), not the last finished week.
  const current = Number(fantasy.latestScoringPeriod) || Number(fantasy.currentMatchupPeriod) || 0;
  if (current && week < current) return "final";

  if (events.length) {
    if (events.every((event) => event.completed)) return "final";
    const started = events.some((event) => event.started || event.completed || Date.parse(event.date) <= now);
    return started ? "live" : "upcoming";
  }

  if (current === week) return "live";
  return "upcoming";
}

export function combineRoundState(weekStates) {
  if (!weekStates.length) return "upcoming";
  if (weekStates.every((state) => state === "final")) return "final";
  if (weekStates.some((state) => state === "live" || state === "final")) return "live";
  return "upcoming";
}

export function earliestKickoff(events) {
  const times = events
    .map((event) => Date.parse(event.date))
    .filter((time) => !Number.isNaN(time));
  if (!times.length) return null;
  return new Date(Math.min(...times)).toISOString();
}

export function formatKickoff(iso, timeZone = "America/Denver") {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
  return `Opens ${when}`;
}

export function weekTitle(weeks) {
  if (!weeks?.length) return "Week";
  if (weeks.length === 1) return `Week ${weeks[0]}`;
  return `Weeks ${weeks[0]}–${weeks[weeks.length - 1]}`;
}

export async function fetchNflWeek(season, week) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${season}&seasontype=2&week=${week}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`NFL scoreboard ${response.status}`);
  const body = await response.json();
  return (body.events || []).map((event) => ({
    date: event.date,
    started: event.status?.type?.state === "in" || event.status?.type?.state === "post",
    completed: Boolean(event.status?.type?.completed),
    name: event.shortName || "",
  }));
}
