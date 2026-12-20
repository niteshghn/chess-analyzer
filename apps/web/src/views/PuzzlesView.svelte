<script lang="ts">
  import { type Puzzle, parsePuzzle, playUci, posFromFen, puzzleBand, uciToSan } from '@ca/core';
  import type { DrawShape } from 'chessground/draw';
  import { onDestroy, onMount } from 'svelte';
  import { api } from '../lib/api';
  import { arrow, boardMove, uciSquares } from '../lib/chess';
  import Board from '../lib/chessground/Board.svelte';
  import { play, sanSound } from '../lib/sound';
  import { app, saveSettings } from '../lib/stores/app.svelte';

  interface Ratings {
    username: string;
    games: { type: string; rating: number; best?: number; win: number; loss: number; draw: number }[];
    puzzles: { rating?: number; best?: number; attempts?: number; solved?: number };
    rush?: number;
  }

  let ratings = $state<Ratings | null>(null);
  let ratingsError = $state('');
  let stats = $state({ attempts: 0, solved: 0, streak: 0 });
  let choosing = $state(!app.settings!.puzzleRating);
  let start = $state(app.settings!.puzzleRating || 1200);
  let error = $state('');

  let puzzle = $state<Puzzle | null>(null);
  // placeholder until a puzzle loads; must be a legal position
  let fen = $state('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  let lastMove = $state<string[] | null>(null);
  let shapes = $state<DrawShape[]>([]);
  let shake = $state(false);
  let phase = $state<'loading' | 'busy' | 'solving' | 'done'>('loading');
  let result = $state<{ solved: boolean; delta?: number } | null>(null);
  let message = $state('');
  let step = 0; // index in puzzle.moves of the move to play
  let done = new Set<string>();
  let run = 0; // bumped when the puzzle changes, so late timers do nothing

  const me = $derived(puzzle && posFromFen(puzzle.fen).turn === 'white' ? 'black' : 'white');
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function loadRatings() {
    ratings = null;
    ratingsError = '';
    try {
      ratings = await api.get<Ratings>('/chesscom/ratings');
      const from = ratings.puzzles.rating ?? ratings.puzzles.best;
      if (!app.settings!.puzzleRating && from) start = from;
    } catch (e) {
      ratingsError = (e as Error).message;
    }
  }
  const username = $derived(app.settings!.username); // so other settings changes do not reload the ratings
  $effect(() => {
    if (username) loadRatings();
  });

  onMount(async () => {
    const { done: ids, ...s } = await api.get('/puzzles');
    done = new Set(ids);
    stats = s;
    if (!choosing) next();
  });
  onDestroy(() => run++);

  async function begin() {
    await saveSettings({ puzzleRating: start });
    start = app.settings!.puzzleRating;
    choosing = false;
    next();
  }

  async function pick(): Promise<Puzzle> {
    const band = puzzleBand(app.settings!.puzzleRating - 100 + Math.random() * 200);
    const res = await fetch(`${import.meta.env.BASE_URL}puzzles/${band}.tsv`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const all = (await res.text()).trimEnd().split('\n');
    const fresh = all.filter((l) => !done.has(l.slice(0, 5)));
    const from = fresh.length ? fresh : all; // everything at this level is done: start repeating
    return parsePuzzle(from[Math.floor(Math.random() * from.length)]);
  }

  async function next() {
    const id = ++run;
    phase = 'loading';
    error = '';
    let p: Puzzle;
    try {
      p = await pick();
    } catch (e) {
      if (id === run) error = `Could not load a puzzle (${(e as Error).message}).`;
      return;
    }
    if (id !== run) return;
    puzzle = p;
    result = null;
    message = '';
    shapes = [];
    step = 0;
    fen = p.fen;
    lastMove = null;
    phase = 'busy';
    await wait(650);
    if (id !== run) return;
    advance();
    phase = 'solving';
  }

  /** Plays the next move of the solution on the board. */
  function advance() {
    const uci = puzzle!.moves[step++];
    play(sanSound(uciToSan(fen, uci)));
    fen = playUci(fen, uci)!;
    lastMove = uciSquares(uci);
  }

  /** The first mistake or the solution decides the rating; later tries on the same puzzle are free. */
  async function record(solved: boolean) {
    if (result) return;
    result = { solved };
    done.add(puzzle!.id);
    const id = run;
    try {
      const { rating, delta, ...s } = await api.post('/puzzles/attempt', { id: puzzle!.id, rating: puzzle!.rating, solved });
      app.settings!.puzzleRating = rating;
      stats = s;
      if (id === run) result = { solved, delta };
    } catch (e) {
      error = `This result was not saved (${(e as Error).message}).`;
    }
  }

  function finish() {
    phase = 'done';
    play('success');
    message = result && !result.solved ? 'That’s the solution.' : 'Solved!';
    record(true);
  }

  async function onMove(orig: string, dest: string) {
    if (!puzzle || phase !== 'solving') return;
    const id = run;
    const m = boardMove(fen, orig, dest);
    const before = { fen, lastMove };
    shapes = [];
    fen = m.fenAfter;
    lastMove = [orig, dest];
    // any checkmate wins, even when it is not the listed one
    if (m.uci !== puzzle.moves[step] && !m.mate) {
      phase = 'busy';
      message = `${m.san} is not the move. Try again, or see the solution.`;
      play('error');
      shake = true;
      record(false);
      await wait(900);
      shake = false;
      if (id !== run) return;
      ({ fen, lastMove } = before);
      phase = 'solving';
      return;
    }
    play(sanSound(m.san));
    step++;
    if (m.mate || step >= puzzle.moves.length) return finish();
    message = `${m.san} is right. Keep going…`;
    phase = 'busy';
    await wait(500);
    if (id !== run) return;
    advance();
    phase = 'solving';
  }

  function hint() {
    record(false);
    const uci = puzzle!.moves[step];
    // first the piece, then the whole move
    shapes = shapes.length ? [arrow(uci, 'green')] : [{ orig: uciSquares(uci)[0] as never, brush: 'yellow' }];
  }

  async function solution() {
    record(false);
    const id = run;
    phase = 'busy';
    shapes = [];
    while (step < puzzle!.moves.length) {
      advance();
      await wait(800);
      if (id !== run) return;
    }
    phase = 'done';
    message = 'That’s the solution.';
  }

  const themeLabel = (t: string) => t.replace(/([A-Z]|\d+)/g, ' $1').toLowerCase().trim();
</script>

<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 max-sm:gap-2 lg:grid-cols-[minmax(0,1fr)_420px]">
  <section class="mx-auto w-full {choosing ? 'max-lg:hidden' : ''}" style="max-width:min(100%, max(280px, calc(100dvh - 130px)))" data-puzzle={puzzle?.id} data-phase={phase}>
    <div class="mb-2 flex items-center gap-2 text-sm text-[#bababa]">
      {#if puzzle}
        <span class="font-semibold text-white">{me === 'white' ? 'White' : 'Black'} to move</span>
        <span class="text-[#6f6d6a]">·</span>
        <span>{phase === 'done' ? 'Finished' : 'Find the best move'}</span>
      {:else}Puzzles{/if}
      <span class="tabular ml-auto font-bold text-white lg:hidden">{app.settings!.puzzleRating || ''}</span>
    </div>
    <Board {fen} orientation={me} {lastMove} movableColor={phase === 'solving' ? me : null} {shapes} {onMove} {shake} />
  </section>

  <aside class="card flex flex-col gap-3 p-4 max-sm:p-3">
    <h1 class="text-lg font-bold text-white max-lg:order-1">Puzzles</h1>

    {#if choosing}
      <form class="space-y-3 rounded-lg bg-[#161512] p-3 text-sm max-lg:order-1" onsubmit={(e) => (e.preventDefault(), begin())}>
        <label class="block font-semibold text-white">
          Start from puzzle rating
          <input class="input mt-1 w-full text-lg" type="number" min="100" max="4000" required bind:value={start} />
        </label>
        {#if ratings?.puzzles.rating}
          <p class="text-[#a6d36f]">{ratings.puzzles.rating} is your current puzzle rating on Chess.com.</p>
        {:else if ratings?.puzzles.best}
          <p class="text-[#f2b15f]">{ratings.puzzles.best} is your best puzzle rating. Chess.com does not share the current one with other websites, so change this if yours is different now.</p>
        {:else if ratings}
          <p class="text-[#8b8987]">Chess.com has no puzzle rating for {ratings.username}. Choose any starting point.</p>
        {/if}
        <button class="btn btn-primary w-full py-2.5">Start puzzles</button>
      </form>
    {:else}
      <div class="flex items-end gap-3 rounded-lg bg-[#161512] p-3 max-lg:order-1">
        <div>
          <div class="text-xs text-[#8b8987]">Your puzzle rating</div>
          <div class="tabular text-3xl font-extrabold text-white" data-testid="puzzle-rating">{app.settings!.puzzleRating}</div>
        </div>
        <div class="tabular ml-auto text-right text-xs text-[#bababa]">
          <div>{stats.solved} of {stats.attempts} solved here</div>
          <div>Streak: {stats.streak}</div>
          <button class="mt-1 text-[#8b8987] underline hover:text-white" onclick={() => ((start = app.settings!.puzzleRating), (choosing = true))}>Change rating</button>
        </div>
      </div>

      {#if error}
        <div class="rounded-lg bg-[#ca3431]/15 px-3 py-2.5 text-sm font-semibold text-[#ff8a7a]" role="alert">
          {error}
          {#if phase === 'loading'}<button class="btn mt-2 w-full" onclick={next}>Try again</button>{/if}
        </div>
      {/if}
      {#if message || result}
        <div class="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold {result && !result.solved ? 'bg-[#ca3431]/15 text-[#ff8a7a]' : 'bg-[#81b64c]/20 text-[#b9e08a]'}" role="status">
          <span>{message || 'Hints count as a miss.'}</span>
          {#if result?.delta !== undefined}<span class="tabular ml-auto text-base">{result.delta > 0 ? '+' : ''}{result.delta}</span>{/if}
        </div>
      {/if}

      {#if phase === 'done' && puzzle}
        <button class="btn btn-primary py-2.5" onclick={next}>Next puzzle →</button>
        <div class="text-sm text-[#bababa]">
          Puzzle rating <b class="tabular text-white">{puzzle.rating}</b>
          {#if puzzle.themes.length}· {puzzle.themes.map(themeLabel).join(', ')}{/if}
          · <a class="underline hover:text-white" href="https://lichess.org/training/{puzzle.id}" target="_blank" rel="noreferrer">View on Lichess</a>
        </div>
      {:else}
        <div class="grid grid-cols-2 gap-2">
          <button class="btn" onclick={hint} disabled={phase !== 'solving'}>💡 Hint</button>
          <button class="btn" onclick={solution} disabled={phase !== 'solving'}>★ Show solution</button>
        </div>
        <p class="text-xs text-[#8b8987]">Only your first try counts. Using a hint or the solution counts as a miss.</p>
      {/if}
    {/if}

    <div class="border-t border-[#2a2825] pt-3 text-sm max-lg:order-1">
      <h2 class="mb-2 font-bold text-white">Your Chess.com ratings</h2>
      {#if !app.settings!.username}
        <button class="btn w-full" onclick={() => (app.showSettings = true)}>Add your Chess.com username</button>
      {:else if ratingsError}
        <p class="text-[#ff8a7a]">{ratingsError}</p>
        <button class="btn mt-2" onclick={loadRatings}>Try again</button>
      {:else if !ratings}
        <p class="text-[#8b8987]">Loading…</p>
      {:else}
        <table class="tabular w-full text-[#bababa]">
          <thead class="text-left text-xs text-[#8b8987]"><tr><th class="font-normal">{ratings.username}</th><th class="text-right font-normal">Now</th><th class="text-right font-normal">Best</th><th class="text-right font-normal">Won / lost / drawn</th></tr></thead>
          <tbody>
            {#each ratings.games as g}
              <tr><td class="py-0.5 capitalize">{g.type}</td><td class="text-right font-bold text-white">{g.rating}</td><td class="text-right">{g.best ?? '–'}</td><td class="text-right">{g.win} / {g.loss} / {g.draw}</td></tr>
            {/each}
            {#if ratings.puzzles.best}
              <tr><td class="py-0.5">Puzzles</td><td class="text-right font-bold text-white">{ratings.puzzles.rating ?? '–'}</td><td class="text-right">{ratings.puzzles.best}</td><td class="text-right">{#if ratings.puzzles.attempts}{ratings.puzzles.solved} of {ratings.puzzles.attempts} solved{/if}</td></tr>
            {/if}
            {#if ratings.rush}<tr><td class="py-0.5">Puzzle Rush</td><td></td><td class="text-right">{ratings.rush}</td><td></td></tr>{/if}
          </tbody>
        </table>
      {/if}
    </div>
  </aside>
</div>
