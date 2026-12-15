// Six teams, played backwards. Seeds 5 and 6, the two worst, bye the first week.
// A higher score is safe and out. The lower score stays in and drops toward last place.
// A bye does not carry points. A tie keeps the worse seed in.

export function buildBracket({ seeds, rounds, points }) {
  const ranked = seeds.map((team, index) => ({
    ...team,
    seed: team.seed ?? index + 1,
  }));
  const bySeed = new Map(ranked.map((team) => [team.seed, team]));
  const [open, semi, finalRound] = rounds;

  const opening = [
    makeGame("open-0", "semi-0", bySeed.get(1), bySeed.get(4), open, points),
    makeGame("open-1", "semi-1", bySeed.get(2), bySeed.get(3), open, points),
  ];
  const semis = [
    makeGame("semi-0", "final-0", withBye(bySeed.get(6), open), loserSide(opening[0]), semi, points),
    makeGame("semi-1", "final-0", withBye(bySeed.get(5), open), loserSide(opening[1]), semi, points),
  ];
  const finals = [makeGame("final-0", null, loserSide(semis[0]), loserSide(semis[1]), finalRound, points)];

  const finalGame = finals[0];
  const lastPlace =
    finalRound.state === "final" && finalGame.continuesId
      ? sideById(finalGame, finalGame.continuesId)
      : null;

  return {
    seeds: ranked.map((team) => sideFrom(team)),
    rounds: [
      { ...meta(open), games: opening },
      { ...meta(semi), games: semis },
      { ...meta(finalRound), games: finals },
    ],
    lastPlace,
  };
}

function meta(round) {
  return {
    id: round.id,
    name: round.name,
    weeks: round.weeks,
    state: round.state,
    startsAt: round.startsAt ?? null,
    startsLabel: round.startsLabel ?? null,
  };
}

function withBye(team, openingRound) {
  const week = openingRound.weeks[0];
  return { ...team, detail: `Bye in week ${week}` };
}

function loserSide(game) {
  if (game.continuesId == null) {
    return {
      tbd: true,
      id: null,
      name: "Loser",
      seed: null,
      detail: loserDetail(game),
    };
  }
  return sideById(game, game.continuesId);
}

function loserDetail(game) {
  if (!game.a.tbd && !game.b.tbd) return `${game.a.name} or ${game.b.name}`;
  const known = [game.a, game.b].filter((side) => !side.tbd);
  if (known.length === 1) return `Drops past ${known[0].name}`;
  return weekLabel(game.weeks);
}

function sideById(game, id) {
  return id === game.a.id ? { ...game.a, detail: null } : { ...game.b, detail: null };
}

function makeGame(id, advancesTo, teamA, teamB, round, points) {
  const a = sideFrom(teamA);
  const b = sideFrom(teamB);
  const playable = !a.tbd && !b.tbd;
  const scoreA = playable ? roundPoints(a.id, round, points) : null;
  const scoreB = playable ? roundPoints(b.id, round, points) : null;

  let safeId = null;
  let continuesId = null;
  let leaderId = null;
  let decidedBy = null;

  if (playable && round.state === "final" && scoreA != null && scoreB != null) {
    if (scoreA > scoreB) {
      safeId = a.id;
      continuesId = b.id;
      decidedBy = "score";
    } else if (scoreB > scoreA) {
      safeId = b.id;
      continuesId = a.id;
      decidedBy = "score";
    } else {
      const betterIsA = a.seed < b.seed;
      safeId = betterIsA ? a.id : b.id;
      continuesId = betterIsA ? b.id : a.id;
      decidedBy = "seed";
    }
  } else if (playable && round.state === "live" && scoreA != null && scoreB != null && scoreA !== scoreB) {
    leaderId = scoreA > scoreB ? a.id : b.id;
  }

  return {
    id,
    advancesTo,
    weeks: round.weeks,
    state: round.state,
    a,
    b,
    scoreA,
    scoreB,
    safeId,
    continuesId,
    leaderId,
    decidedBy,
  };
}

function roundPoints(teamId, round, points) {
  if (round.state === "upcoming") return null;
  let total = 0;
  for (const week of round.weeks) {
    total += Number(points?.[teamId]?.[week] ?? 0);
  }
  return Math.round(total * 100) / 100;
}

function sideFrom(team) {
  if (!team || team.tbd) {
    return {
      tbd: true,
      id: null,
      name: team?.name || "To be decided",
      seed: null,
      abbrev: null,
      logo: null,
      wins: null,
      losses: null,
      ties: null,
      detail: team?.detail || null,
    };
  }
  return {
    tbd: false,
    id: team.id,
    name: team.name,
    seed: team.seed ?? null,
    abbrev: team.abbrev ?? null,
    logo: team.logo ?? null,
    wins: team.wins ?? null,
    losses: team.losses ?? null,
    ties: team.ties ?? null,
    detail: team.detail ?? null,
  };
}

function weekLabel(weeks) {
  if (!weeks?.length) return "";
  if (weeks.length === 1) return `Week ${weeks[0]}`;
  return `Weeks ${weeks[0]}–${weeks[weeks.length - 1]}`;
}
