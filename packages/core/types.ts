export type Color = 'white' | 'black';

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'tricky'
  | 'book'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export type TacticalMotif =
  | 'hanging_piece'
  | 'material_blunder'
  | 'missed_capture'
  | 'missed_fork'
  | 'allowed_fork'
  | 'missed_pin'
  | 'missed_skewer'
  | 'missed_discovered_attack'
  | 'missed_mate'
  | 'allowed_mate'
  | 'back_rank'
  | 'king_safety'
  | 'trapped_piece'
  | 'endgame_conversion'
  | 'time_trouble'
  | 'impulsive';

export type Phase = 'opening' | 'middlegame' | 'endgame';

export interface PlayerInfo {
  username: string;
  rating: number;
  result: string;
}

export interface GameRecord {
  id: string;
  source: 'chesscom' | 'pgn';
  url?: string;
  pgn: string;
  endTime: number;
  timeControl: string;
  timeClass: 'bullet' | 'blitz' | 'rapid' | 'daily' | 'classical';
  rated: boolean;
  white: PlayerInfo;
  black: PlayerInfo;
  userColor?: Color;
  eco?: string;
  openingName?: string;
  analysisStatus: 'none' | 'queued' | 'analyzing' | 'done' | 'error';
  // filled when listing analyzed games
  whiteAccuracy?: number;
  blackAccuracy?: number;
  badgeCounts?: { brilliant: number; great: number; blunder: number; mistake: number; miss: number };
}

/** One engine line; score is from the side-to-move's perspective. */
export interface EngineLine {
  cp?: number;
  mate?: number;
  pv: string[]; // uci
  pvSan?: string[];
  depth: number;
}

/** A parsed move from a PGN (before engine analysis). */
export interface ParsedPly {
  ply: number;
  color: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  clockSec?: number;
  timeSpentSec?: number;
}

export interface PlyAnalysis extends ParsedPly {
  /** Eval of the position after this move, from White's perspective (for the bar & graph). */
  evalCp?: number;
  evalMate?: number;
  winPctBefore: number; // mover's perspective
  winPctAfter: number; // mover's perspective
  whiteWinPct: number; // after the move, White's perspective (graph)
  deltaW: number;
  accuracy: number;
  classification: MoveClassification;
  phase: Phase;
  bestMoveUci: string;
  bestMoveSan: string;
  topLines: EngineLine[]; // MultiPV lines at fenBefore (mover's perspective)
  replyLine?: EngineLine; // engine best line at fenAfter (opponent to move): the refutation / continuation
  motifs: TacticalMotif[];
  ruleExplanation: string;
  llmExplanation?: string;
}

export type ClassCounts = Record<MoveClassification, number>;

export interface PhaseStat {
  accuracy: number | null;
  classification: MoveClassification | null;
  moves: number;
}

export type PhaseBreakdown = Record<Phase, PhaseStat>;

export interface GameAnalysis {
  gameId: string;
  engineId: string;
  depth: number;
  analyzedAt: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteEstRating: number;
  blackEstRating: number;
  phaseStats: { white: PhaseBreakdown; black: PhaseBreakdown };
  counts: { white: ClassCounts; black: ClassCounts };
  coachSummary?: string;
  ruleSummary: string;
  initialEval: { cp?: number; mate?: number };
  plies: PlyAnalysis[];
}

export interface MistakeDrill {
  id: string;
  gameId: string;
  ply: number;
  fenBeforeOpponentMove: string | null;
  opponentMoveUci: string | null;
  fenToSolve: string;
  userColor: Color;
  playedMoveUci: string;
  playedMoveSan: string;
  classification: 'inaccuracy' | 'mistake' | 'miss' | 'blunder';
  bestMoveUci: string;
  bestMoveSan: string;
  acceptedMovesUci: string[];
  solutionLineUci: string[];
  refutationLineUci: string[];
  motifs: TacticalMotif[];
  hint: string;
  explanation: string;
  openingName?: string;
  phase: Phase;
  moveNumber: number;
  // SM-2
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  nextReviewAt: number;
  attempts: number;
  lastResult?: 'solved' | 'hinted' | 'failed';
}

export const CLASSIFICATIONS: MoveClassification[] = [
  'brilliant',
  'great',
  'tricky',
  'book',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

export const CLASS_META: Record<MoveClassification, { label: string; symbol: string; color: string }> = {
  brilliant: { label: 'Brilliant', symbol: '!!', color: '#1baca6' },
  great: { label: 'Great', symbol: '!', color: '#5c8bb0' },
  tricky: { label: 'Tricky', symbol: '!?', color: '#8c56b8' },
  book: { label: 'Book', symbol: '📖', color: '#a88865' },
  best: { label: 'Best', symbol: '★', color: '#81b64c' },
  excellent: { label: 'Excellent', symbol: '👍', color: '#96bc4b' },
  good: { label: 'Good', symbol: '✓', color: '#96af8b' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: '#f7c631' },
  mistake: { label: 'Mistake', symbol: '?', color: '#e58f2a' },
  miss: { label: 'Miss', symbol: '✕', color: '#ff6b57' },
  blunder: { label: 'Blunder', symbol: '??', color: '#ca3431' },
};

export const MOTIF_LABEL: Record<TacticalMotif, string> = {
  hanging_piece: 'Hanging piece',
  material_blunder: 'Material blunder',
  missed_capture: 'Missed capture',
  missed_fork: 'Missed fork',
  allowed_fork: 'Allowed fork',
  missed_pin: 'Missed pin',
  missed_skewer: 'Missed skewer',
  missed_discovered_attack: 'Missed discovered attack',
  missed_mate: 'Missed mate',
  allowed_mate: 'Allowed mate',
  back_rank: 'Back-rank weakness',
  king_safety: 'King safety',
  trapped_piece: 'Trapped piece',
  endgame_conversion: 'Endgame conversion drop',
  time_trouble: 'Time trouble',
  impulsive: 'Too-fast move',
};

export const emptyCounts = (): ClassCounts =>
  Object.fromEntries(CLASSIFICATIONS.map((c) => [c, 0])) as ClassCounts;
