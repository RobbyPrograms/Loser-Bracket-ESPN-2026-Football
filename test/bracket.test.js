import assert from "node:assert/strict";
import test from "node:test";
import { buildBracket } from "../lib/bracket.js";
import { lineupForTeam, pickLosers, playoffRounds, scoreForTeam } from "../lib/espn.js";
import { PREVIEW_TEAMS } from "../lib/preview.js";
import { classifyScoringWeek } from "../lib/weeks.js";

const rounds = [
  { id: "open", name: "Opening round", weeks: [15], state: "final" },
  { id: "semi", name: "Semifinals", weeks: [16], state: "final" },
  { id: "final", name: "Championship", weeks: [17], state: "final" },
];

function seeds() {
  return PREVIEW_TEAMS.map((team, index) => ({ ...team, seed: index + 1 }));
}

test("the two worst bye week 15, and a loss drops you toward last place", () => {
  const points = {
    "preview-1": { 15: 120, 16: 10, 17: 10 },
    "preview-2": { 15: 110, 16: 10, 17: 10 },
    "preview-3": { 15: 80, 16: 90, 17: 10 },
    "preview-4": { 15: 90, 16: 100, 17: 10 },
    "preview-5": { 15: 200, 16: 60, 17: 95 },
    "preview-6": { 15: 180, 16: 70, 17: 80 },
  };
  const bracket = buildBracket({ seeds: seeds(), rounds, points });
  const open = bracket.rounds[0];

  assert.deepEqual(
    open.games.map((game) => [game.a.name, game.b.name, game.safeId, game.continuesId]),
    [
      ["Pubi Pluckers", "Taste of a Long Night", "preview-1", "preview-4"],
      ["Livin On A Prayer", "Cheeks", "preview-2", "preview-3"],
    ],
  );

  const semis = bracket.rounds[1];
  assert.equal(semis.games[0].a.name, "Buddy's Brilliant Team");
  assert.equal(semis.games[0].a.detail, "Bye in week 15");
  assert.equal(semis.games[0].scoreA, 70);
  assert.equal(semis.games[0].b.name, "Taste of a Long Night");
  assert.equal(semis.games[0].continuesId, "preview-6");
  assert.equal(semis.games[1].a.name, "Jamar Jackson");
  assert.equal(semis.games[1].continuesId, "preview-5");
  assert.equal(bracket.lastPlace.name, "Buddy's Brilliant Team");
});

test("later rounds name the loser instead of nesting winner-of-winner", () => {
  const upcoming = rounds.map((round) => ({ ...round, state: "upcoming" }));
  const bracket = buildBracket({ seeds: seeds(), rounds: upcoming, points: {} });
  const semi = bracket.rounds[1].games[0];
  const finalGame = bracket.rounds[2].games[0];
  assert.equal(semi.a.name, "Buddy's Brilliant Team");
  assert.equal(semi.b.name, "Loser");
  assert.equal(semi.b.detail, "Pubi Pluckers or Taste of a Long Night");
  assert.equal(finalGame.a.name, "Loser");
  assert.equal(finalGame.a.detail, "Drops past Buddy's Brilliant Team");
  assert.equal(finalGame.b.detail, "Drops past Jamar Jackson");
});

test("a live week shows who is safe if the score holds and does not drop anyone yet", () => {
  const liveRounds = rounds.map((round, index) => ({
    ...round,
    state: index === 0 ? "live" : "upcoming",
  }));
  const points = {
    "preview-1": { 15: 40 },
    "preview-4": { 15: 55 },
  };
  const bracket = buildBracket({ seeds: seeds(), rounds: liveRounds, points });
  const first = bracket.rounds[0].games[0];
  assert.equal(first.leaderId, "preview-4");
  assert.equal(first.continuesId, null);
  assert.equal(bracket.rounds[1].games[0].b.tbd, true);
  assert.equal(bracket.lastPlace, null);
});

test("an upcoming week stays blank even if old points are sitting on the team", () => {
  const upcoming = rounds.map((round) => ({ ...round, state: "upcoming" }));
  const points = { "preview-4": { 15: 99 }, "preview-5": { 15: 1 } };
  const bracket = buildBracket({ seeds: seeds(), rounds: upcoming, points });
  assert.equal(bracket.rounds[0].games[0].scoreA, null);
  assert.equal(bracket.rounds[0].games[0].continuesId, null);
});

test("a tie keeps the worse seed in", () => {
  const points = {
    "preview-1": { 15: 100 },
    "preview-4": { 15: 100 },
  };
  const onlyOpen = rounds.map((round, index) => ({
    ...round,
    state: index === 0 ? "final" : "upcoming",
  }));
  const game = buildBracket({ seeds: seeds(), rounds: onlyOpen, points }).rounds[0].games[0];
  assert.equal(game.safeId, "preview-1");
  assert.equal(game.continuesId, "preview-4");
  assert.equal(game.decidedBy, "seed");
});

test("the bottom six follow ESPN rank, with the two best missing teams on the bye", () => {
  const teams = [
    { id: 1, name: "LeatherHeads", wins: 12, losses: 2, pointsFor: 1800, playoffSeed: 1, rankCalculatedFinal: 1 },
    { id: 2, name: "Jahmyr's Breece Hurts", wins: 9, losses: 5, pointsFor: 1600, playoffSeed: 2, rankCalculatedFinal: 2 },
    { id: 3, name: "Nacua matata", wins: 8, losses: 6, pointsFor: 1550, playoffSeed: 3, rankCalculatedFinal: 3 },
    { id: 4, name: "Robert's Rowdy Team", wins: 8, losses: 6, pointsFor: 1500, playoffSeed: 4, rankCalculatedFinal: 4 },
    { id: 5, name: "9 Inch Males", wins: 7, losses: 7, pointsFor: 1490, playoffSeed: 5, rankCalculatedFinal: 5 },
    { id: 6, name: "GOLDEN TAinTE", wins: 7, losses: 7, pointsFor: 1480, playoffSeed: 6, rankCalculatedFinal: 6 },
    ...PREVIEW_TEAMS.map((team) => ({
      ...team,
      playoffSeed: 0,
      rankCalculatedFinal: team.rank,
      pointsFor: 1400 - team.rank,
    })),
  ];
  const losers = pickLosers(teams, 6);
  assert.deepEqual(
    losers.map((team) => team.name),
    PREVIEW_TEAMS.map((team) => team.name),
  );
});

test("playoff weeks come from the ESPN schedule, not the consolation pairings", () => {
  const roundsFromSchedule = playoffRounds(
    { matchupPeriods: { 14: [14], 15: [15], 16: [16], 17: [17] } },
    [
      { matchupPeriodId: 14, playoffTierType: "NONE" },
      { matchupPeriodId: 15, playoffTierType: "WINNERS_BRACKET" },
      { matchupPeriodId: 16, playoffTierType: "LOSERS_CONSOLATION_LADDER" },
      { matchupPeriodId: 17, playoffTierType: "WINNERS_BRACKET" },
    ],
    [],
  );
  assert.deepEqual(
    roundsFromSchedule.map((round) => round.weeks),
    [[15], [16], [17]],
  );
});

test("a two-week championship sums both scoring periods", () => {
  const roundsFromSchedule = playoffRounds(
    { matchupPeriods: { 15: [15], 16: [16], 17: [17, 18] } },
    [
      { matchupPeriodId: 15, playoffTierType: "WINNERS_BRACKET" },
      { matchupPeriodId: 16, playoffTierType: "WINNERS_BRACKET" },
      { matchupPeriodId: 17, playoffTierType: "WINNERS_BRACKET" },
    ],
    [],
  );
  assert.deepEqual(roundsFromSchedule[2].weeks, [17, 18]);

  const bracket = buildBracket({
    seeds: seeds(),
    rounds: [
      { id: "open", name: "Opening round", weeks: [15], state: "final" },
      { id: "semi", name: "Semifinals", weeks: [16], state: "final" },
      { id: "final", name: "Championship", weeks: [17, 18], state: "final" },
    ],
    points: {
      "preview-1": { 15: 100 },
      "preview-2": { 15: 100 },
      "preview-3": { 15: 40, 16: 40 },
      "preview-4": { 15: 50, 16: 50 },
      "preview-5": { 16: 10, 17: 20, 18: 20 },
      "preview-6": { 16: 10, 17: 40, 18: 30 },
    },
  });
  const finalGame = bracket.rounds[2].games[0];
  assert.equal(finalGame.a.name, "Buddy's Brilliant Team");
  assert.equal(finalGame.b.name, "Jamar Jackson");
  assert.equal(finalGame.scoreA, 70);
  assert.equal(finalGame.scoreB, 40);
  assert.equal(finalGame.safeId, "preview-6");
  assert.equal(bracket.lastPlace.name, "Jamar Jackson");
});

test("live matchup points ignore a projection copied into the live field", () => {
  const team = { id: 9, pointsByScoringPeriod: { 15: 12 } };
  const schedule = [
    {
      matchupPeriodId: 15,
      home: {
        teamId: 9,
        totalPoints: 18.4,
        totalPointsLive: 124.2,
        totalProjectedPointsLive: 124.2,
      },
      away: { teamId: 3, totalPoints: 0 },
    },
  ];
  const score = scoreForTeam(team, 15, schedule, { 15: [15] }, "live");
  assert.equal(score, 18.4);
});

test("a week 15 roster lists starters, then bench, with live points", () => {
  const schedule = [
    {
      matchupPeriodId: 15,
      home: {
        teamId: 9,
        rosterForCurrentScoringPeriod: {
          entries: [
            {
              lineupSlotId: 20,
              playerId: 2,
              injuryStatus: "QUESTIONABLE",
              playerPoolEntry: { appliedStatTotal: 4, lineupLocked: false, player: { fullName: "Bench Back", id: 2 } },
            },
            {
              lineupSlotId: 2,
              playerId: 1,
              injuryStatus: "NORMAL",
              playerPoolEntry: { appliedStatTotal: 18.4, lineupLocked: true, player: { fullName: "Jonathan Taylor", id: 1 } },
            },
          ],
        },
      },
    },
  ];
  const lineup = lineupForTeam(9, 15, schedule, { 15: [15] });
  assert.deepEqual(
    lineup.map((player) => [player.name, player.slot, player.bench, player.points, player.locked, player.injury]),
    [
      ["Jonathan Taylor", "RB", false, 18.4, true, null],
      ["Bench Back", "BE", true, 4, false, "Q"],
    ],
  );
  assert.deepEqual(lineupForTeam(9, 16, schedule, { 16: [16] }), []);
});

test("starter lineup total is the live score when the box score is present", () => {
  const team = { id: 9, pointsByScoringPeriod: { 15: 10 } };
  const schedule = [
    {
      matchupPeriodId: 15,
      home: {
        teamId: 9,
        totalPoints: 10,
        rosterForCurrentScoringPeriod: {
          entries: [
            { lineupSlotId: 0, playerPoolEntry: { appliedStatTotal: 18 } },
            { lineupSlotId: 2, playerPoolEntry: { appliedStatTotal: 7.5 } },
            { lineupSlotId: 20, playerPoolEntry: { appliedStatTotal: 30 } },
            { lineupSlotId: 21, playerPoolEntry: { appliedStatTotal: 12 } },
          ],
        },
      },
    },
  ];
  assert.equal(scoreForTeam(team, 15, schedule, { 15: [15] }, "live"), 25.5);
});

test("Tuesday before Thursday night, week 15 has not started", () => {
  const state = classifyScoringWeek({
    week: 15,
    now: Date.parse("2026-12-15T20:00:00Z"),
    fantasy: { finalScoringPeriod: 14, latestScoringPeriod: 15, currentMatchupPeriod: 15 },
    events: [{ date: "2026-12-18T01:15:00Z", started: false, completed: false }],
  });
  assert.equal(state, "upcoming");
});

test("week 15 is live after the first kickoff", () => {
  const state = classifyScoringWeek({
    week: 15,
    now: Date.parse("2026-12-18T02:00:00Z"),
    fantasy: { finalScoringPeriod: 14, latestScoringPeriod: 15, currentMatchupPeriod: 15 },
    events: [{ date: "2026-12-18T01:15:00Z", started: true, completed: false }],
  });
  assert.equal(state, "live");
});

test("finalScoringPeriod is the end of the season, so week 15 stays unopened on Tuesday", () => {
  const state = classifyScoringWeek({
    week: 15,
    now: Date.parse("2026-12-15T20:00:00Z"),
    fantasy: { finalScoringPeriod: 17, latestScoringPeriod: 15, currentMatchupPeriod: 15 },
    events: [{ date: "2026-12-18T01:15:00Z", started: false, completed: false }],
  });
  assert.equal(state, "upcoming");
  assert.equal(
    classifyScoringWeek({
      week: 14,
      fantasy: { finalScoringPeriod: 17, latestScoringPeriod: 15, currentMatchupPeriod: 15 },
      events: [],
    }),
    "final",
  );
});

test("a closed ESPN scoring period is final", () => {
  const state = classifyScoringWeek({
    week: 15,
    fantasy: { finalScoringPeriod: 15, latestScoringPeriod: 16, currentMatchupPeriod: 16 },
    events: [],
  });
  assert.equal(state, "final");
});

test("the week is final once every NFL game is complete", () => {
  const state = classifyScoringWeek({
    week: 15,
    fantasy: { finalScoringPeriod: 14, latestScoringPeriod: 15, currentMatchupPeriod: 15 },
    events: [
      { date: "2026-12-18T01:15:00Z", started: true, completed: true },
      { date: "2026-12-22T01:20:00Z", started: true, completed: true },
    ],
  });
  assert.equal(state, "final");
});
