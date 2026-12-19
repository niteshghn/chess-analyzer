import type { MotifDetails } from './motifs';
import type { GameAnalysis, MoveClassification, TacticalMotif } from './types';
import { CLASS_META } from './types';

const list = (xs: string[]) =>
  xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

export interface ExplainInput {
  san: string;
  classification: MoveClassification;
  motifs: TacticalMotif[];
  details: MotifDetails;
  bestSan: string;
  replySan?: string; // opponent's best reply after the played move
  bestLineSan: string[];
}

/** Instant, zero-token Chess.com-style sentence for a move. */
export function explainMove(i: ExplainInput): string {
  const { san, bestSan, replySan, details: d, motifs: m } = i;
  const label = CLASS_META[i.classification].label.toLowerCase();
  const bestTail = bestSan && bestSan !== san ? ` ${bestSan} was best.` : '';
  switch (i.classification) {
    case 'book':
      return `${san} is a book move.`;
    case 'best':
      return `${san} is the best move.`;
    case 'brilliant':
      return `${san} is brilliant! It gives up material, but the engine confirms the sacrifice works.`;
    case 'great':
      return `${san} is a great move — the only move that keeps your advantage here.`;
    case 'tricky':
      return `${san} is tricky. It's not quite best, but your opponent has only one good answer${replySan ? ` (${replySan})` : ''}.`;
    case 'excellent':
    case 'good':
      return `${san} is ${label === 'excellent' ? 'an excellent' : 'a good'} move.${bestTail}`;
  }
  const parts: string[] = [];
  if (m.includes('allowed_mate')) {
    parts.push(`It allows a forced mate in ${d.mateIn}${replySan ? ` starting with ${replySan}` : ''}.`);
    if (m.includes('back_rank')) parts.push('Your back rank is weak.');
  } else if (m.includes('hanging_piece') && d.lostPiece)
    parts.push(
      `It leaves your ${d.lostPiece.role} on ${d.lostPiece.square} unprotected — ${replySan} wins it.`,
    );
  else if (m.includes('allowed_fork') && d.forkTargets)
    parts.push(`It allows ${replySan}, forking your ${list(d.forkTargets)}.`);
  else if (m.includes('trapped_piece') && d.trapped)
    parts.push(`After ${replySan}, your ${d.trapped.role} on ${d.trapped.square} is trapped.`);
  else if (m.includes('material_blunder') && replySan) parts.push(`It loses material after ${replySan}.`);
  else if (m.includes('king_safety') && replySan) parts.push(`It exposes your king to ${replySan}.`);

  if (m.includes('missed_mate')) parts.push(`You missed mate in ${d.mateIn} with ${bestSan}.`);
  else if (m.includes('missed_fork') && d.forkTargets && !m.includes('allowed_fork'))
    parts.push(`You missed ${bestSan}, forking the ${list(d.forkTargets)}.`);
  else if (m.includes('missed_pin') && d.pinned)
    parts.push(`You missed ${bestSan}, pinning the ${d.pinned.front} to the ${d.pinned.back}.`);
  else if (m.includes('missed_skewer') && d.pinned)
    parts.push(`You missed ${bestSan}, skewering the ${d.pinned.front} and ${d.pinned.back}.`);
  else if (m.includes('missed_discovered_attack'))
    parts.push(`You missed ${bestSan}, a discovered attack on the ${d.discoveredTarget}.`);
  else if (m.includes('missed_capture')) parts.push(`You missed ${bestSan}, which wins material.`);
  else if (bestSan && bestSan !== san) parts.push(`${bestSan} was best.`);

  if (m.includes('endgame_conversion')) parts.push('This lets a winning endgame slip.');
  if (m.includes('time_trouble')) parts.push('You were short on time.');
  if (m.includes('impulsive')) parts.push('You played it in under 2.5 seconds with plenty of time left.');
  const head =
    i.classification === 'miss'
      ? `${san} misses a chance to punish your opponent's mistake.`
      : `${san} is ${i.classification === 'inaccuracy' ? 'an inaccuracy' : `a ${label}`}.`;
  return [head, ...parts].join(' ');
}

const HINTS: [TacticalMotif, string][] = [
  ['missed_mate', 'There is a forced checkmate. Start with checks.'],
  ['allowed_mate', "Your king is in danger. Look at your opponent's checks before you move."],
  ['back_rank', 'Watch your back rank — does your king have an escape square?'],
  ['missed_fork', 'One of your pieces can attack two targets at once.'],
  ['missed_pin', 'Look for a piece you can pin to something more valuable behind it.'],
  ['missed_skewer', 'Line up an attack through a valuable piece to the one behind it.'],
  ['missed_discovered_attack', 'Moving one piece can unleash another. Look for a discovered attack.'],
  ['missed_capture', 'Something is loose. Count attackers and defenders — can you win material?'],
  ['hanging_piece', 'Check which of your pieces is undefended before you move.'],
  ['allowed_fork', "Look at your opponent's knight and queen moves — is a fork coming?"],
  ['trapped_piece', 'Make sure your pieces keep escape squares.'],
  ['king_safety', 'Your king needs attention. What checks does your opponent have?'],
  ['endgame_conversion', "You're winning. Find the move that keeps it simple and safe."],
];

export function hintFor(motifs: TacticalMotif[]): string {
  return (
    HINTS.find(([m]) => motifs.includes(m))?.[1] ??
    'Look for forcing moves first: checks, captures and threats.'
  );
}

/** Short, deterministic game takeaway used for the Summary coach bubble. */
export function summarizeGame(
  a: Pick<GameAnalysis, 'plies' | 'whiteAccuracy' | 'blackAccuracy'>,
  result: string,
): string {
  const worst = [...a.plies].sort((x, y) => y.deltaW - x.deltaW)[0];
  const winner = result === '1-0' ? 'White' : result === '0-1' ? 'Black' : null;
  const head = winner ? `${winner} won.` : result === '1/2-1/2' ? 'The game was drawn.' : 'Game over.';
  if (!worst || worst.deltaW < 10) return `${head} A clean game with no big swings.`;
  const moveNo = `${Math.ceil(worst.ply / 2)}${worst.color === 'white' ? '.' : '...'}`;
  const who = worst.color === 'white' ? 'White' : 'Black';
  const brill = a.plies.filter((p) => p.classification === 'brilliant').length;
  return `${head} The turning point was ${moveNo}${worst.san} — ${who}'s ${CLASS_META[worst.classification].label.toLowerCase()} swung the game by ${Math.round(worst.deltaW)}% win chance.${brill ? ` There ${brill === 1 ? 'was a brilliant move' : `were ${brill} brilliant moves`} too!` : ''}`;
}
