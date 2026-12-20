/** Puzzles live in apps/web/public/puzzles/<band>.tsv, one file per 50 rating points (see scripts/build-puzzles.ts). */
export const PUZZLE_BAND = { size: 50, min: 400, max: 2900 };

export interface Puzzle {
  id: string;
  rating: number;
  /** Position before the opponent's move; moves[0] is that move and the solver answers with moves[1]. */
  fen: string;
  moves: string[];
  themes: string[];
}

export function parsePuzzle(line: string): Puzzle {
  const [id, rating, fen, moves, themes] = line.split('\t');
  return {
    id,
    rating: Number(rating),
    fen,
    moves: moves.split(' '),
    themes: themes ? themes.split(' ') : [],
  };
}

export const puzzleBand = (rating: number) =>
  Math.max(
    PUZZLE_BAND.min,
    Math.min(PUZZLE_BAND.max, Math.floor(rating / PUZZLE_BAND.size) * PUZZLE_BAND.size),
  );

/** Elo update. The first 20 puzzles move the rating twice as fast, so a wrong starting point corrects itself. */
export function nextPuzzleRating(rating: number, puzzleRating: number, solved: boolean, attempts: number) {
  const expected = 1 / (1 + 10 ** ((puzzleRating - rating) / 400));
  return Math.max(100, Math.round(rating + (attempts < 20 ? 40 : 20) * (Number(solved) - expected)));
}
