// Best of the eliminated teams first. Seeds 5 and 6, the two worst, bye week 15.
export const PREVIEW_TEAMS = [
  { id: "preview-1", name: "Pubi Pluckers", wins: 7, losses: 7, ties: 0, rank: 7 },
  { id: "preview-2", name: "Livin On A Prayer", wins: 7, losses: 7, ties: 0, rank: 8 },
  { id: "preview-3", name: "Cheeks", wins: 7, losses: 7, ties: 0, rank: 9 },
  { id: "preview-4", name: "Taste of a Long Night", wins: 6, losses: 8, ties: 0, rank: 10 },
  { id: "preview-5", name: "Jamar Jackson", wins: 3, losses: 11, ties: 0, rank: 11 },
  { id: "preview-6", name: "Buddy's Brilliant Team", wins: 3, losses: 11, ties: 0, rank: 12 },
];

export const LEAGUE_ID = "2056402237";
export const SEASON = 2026;
export const LEAGUE_NAME = "2027 Fellas League";
export const DEFAULT_ROUNDS = [
  { id: "open", name: "Opening round", matchupPeriodId: 15, weeks: [15] },
  { id: "semi", name: "Semifinals", matchupPeriodId: 16, weeks: [16] },
  { id: "final", name: "Last place", matchupPeriodId: 17, weeks: [17] },
];
