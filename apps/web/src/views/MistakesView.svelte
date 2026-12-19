<script lang="ts">
  import { CLASS_META, type MistakeDrill, MOTIF_LABEL, playUci, pvToSan, uciToSan } from '@ca/core';
  import type { DrawShape } from 'chessground/draw';
  import { onMount } from 'svelte';
  import ClassIcon from '../components/ClassIcon.svelte';
  import CoachBubble from '../components/CoachBubble.svelte';
  import { api } from '../lib/api';
  import { boardMove, uciSquares } from '../lib/chess';
  import BoardThemePicker from '../components/BoardThemePicker.svelte';
  import Board from '../lib/chessground/Board.svelte';
  import { play, sanSound } from '../lib/sound';
  import { app, PROVIDER_LABEL, refreshDue } from '../lib/stores/app.svelte';

  type Drill = MistakeDrill & {
    status: string;
    game: { white: { username: string; rating: number }; black: { username: string; rating: number }; timeControl: string; timeClass: string; endTime: number };
  };

  const gameFilter = app.route.query.game;
  let all = $state<Drill[]>([]);
  let stats = $state({ total: 0, due: 0, mastered: 0, struggling: 0, new: 0 });
  let status = $state(gameFilter ? '' : 'due');
  let severity = $state<Set<string>>(new Set(['blunder', 'miss', 'mistake']));
  let theme = $state('');
  let opening = $state('');
  let showFilters = $state(false);
  let idx = $state(0);
  let sessionDone = $state(0);
  let loaded = $state(false);

  // drill board state
  // placeholder until start(d) runs; must be a legal position or Board's posFromFen throws on mount
  let fen = $state('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  let lastMove = $state<string[] | null>(null);
  let movable = $state<'white' | 'black' | null>(null);
  let shapes = $state<DrawShape[]>([]);
  let shake = $state(false);
  let phase = $state<'intro' | 'solving' | 'busy' | 'solved'>('intro');
  let step = $state(0);
  let hintLevel = $state(0);
  let failed = $state(false);
  let altSolved = $state(false);
  let feedback = $state<{ kind: 'info' | 'good' | 'bad' | 'warn' | 'success'; text: string } | null>(null);
  let outcome = $state<{ result: string; intervalDays: number } | null>(null);
  let coachWhy = $state<{ loading: boolean; text?: string } | null>(null);
  let stepFen = ''; // position the user must move from at the current step
  let stepLast: string[] | null = null;
  let usedHint = false;

  const THEMES: Record<string, (d: Drill) => boolean> = {
    hanging: (d) => d.motifs.some((m) => ['hanging_piece', 'material_blunder', 'trapped_piece'].includes(m)),
    tactics: (d) => d.motifs.some((m) => m.startsWith('missed_')),
    opening: (d) => d.phase === 'opening',
    endgame: (d) => d.phase === 'endgame',
    time: (d) => d.motifs.some((m) => m === 'time_trouble' || m === 'impulsive'),
  };
  const drills = $derived(
    all.filter(
      (d) =>
        severity.has(d.classification) &&
        (!theme || THEMES[theme](d)) &&
        (!opening || (d.openingName ?? '').toLowerCase().includes(opening.toLowerCase())),
    ),
  );
  const d = $derived<Drill | undefined>(drills[idx]);

  async function load() {
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (gameFilter) q.set('gameId', gameFilter);
    const r = await api.get(`/drills?${q}`);
    all = r.drills;
    stats = r.stats;
    loaded = true;
    idx = 0;
  }
  onMount(load);

  let loadedId = '';
  $effect(() => {
    if (d && d.id !== loadedId) {
      loadedId = d.id;
      start(d);
    }
  });

  function start(x: Drill) {
    phase = 'intro';
    step = 0;
    hintLevel = 0;
    failed = false;
    altSolved = false;
    feedback = null;
    outcome = null;
    coachWhy = null;
    shapes = [];
    movable = null;
    stepFen = x.fenToSolve;
    stepLast = x.opponentMoveUci ? uciSquares(x.opponentMoveUci) : null;
    usedHint = false;
    if (x.fenBeforeOpponentMove && x.opponentMoveUci) {
      fen = x.fenBeforeOpponentMove;
      lastMove = null;
      const san = uciToSan(x.fenBeforeOpponentMove, x.opponentMoveUci);
      setTimeout(() => {
        if (loadedId !== x.id) return;
        fen = x.fenToSolve;
        lastMove = uciSquares(x.opponentMoveUci!);
        play(sanSound(san));
        phase = 'solving';
        movable = x.userColor;
      }, 650);
    } else {
      fen = x.fenToSolve;
      lastMove = null;
      phase = 'solving';
      movable = x.userColor;
    }
  }

  const arrow = (uci: string, brush: string): DrawShape => {
    const [o, dd] = uciSquares(uci);
    return { orig: o as never, dest: dd as never, brush };
  };

  function bounce(text: string, kind: 'bad' | 'warn', showFen: string, showLast: string[], refute?: string) {
    failed = true;
    play('error');
    shake = true;
    setTimeout(() => (shake = false), 400);
    feedback = { kind, text };
    fen = showFen;
    lastMove = showLast;
    shapes = refute ? [arrow(refute, 'red')] : [];
    movable = null;
    const id = d!.id;
    setTimeout(() => {
      if (loadedId !== id) return;
      fen = stepFen;
      lastMove = stepLast;
      phase = 'solving';
      movable = d!.userColor;
    }, 1700);
  }

  async function onMove(orig: string, dest: string) {
    if (!d || phase !== 'solving') return;
    const x = d;
    const m = boardMove(fen, orig, dest);
    const expected = x.solutionLineUci[step];
    shapes = [];
    if (step === 0 && m.uci === x.playedMoveUci) {
      const ref = x.refutationLineUci[0];
      const refSan = ref ? pvToSan(m.fenAfter, [ref], 1)[0] : '';
      return bounce(`That's the exact ${CLASS_META[x.classification].label.toLowerCase()} from your game!${refSan ? ` Your opponent answers ${refSan}.` : ''} Try again.`, 'warn', m.fenAfter, [orig, dest], ref);
    }
    let ok = m.uci === expected || (step === 0 && x.acceptedMovesUci.includes(m.uci));
    let reply = m.uci === expected ? x.solutionLineUci[step + 1] : undefined;
    if (!ok) {
      phase = 'busy';
      movable = null;
      fen = m.fenAfter;
      lastMove = [orig, dest];
      feedback = { kind: 'info', text: 'Checking with Stockfish…' };
      const c = await api.post('/drills/check-move', { fen: stepFen, uci: m.uci });
      if (loadedId !== x.id) return;
      ok = c.ok;
      reply = c.replyUci;
      if (!ok) return bounce(`Not quite — ${m.san} loses ${Math.round(c.deltaW)}% win chance${c.replySan ? ` after the reply ${c.replySan}` : ''}. Try again.`, 'bad', m.fenAfter, [orig, dest], c.replyUci);
    }
    // correct (or engine-approved alternative)
    fen = m.fenAfter;
    lastMove = [orig, dest];
    play(sanSound(m.san));
    const onLine = m.uci === expected;
    if (step === 0 && !onLine) altSolved = true;
    step++;
    if (onLine && step < x.solutionLineUci.length && reply) {
      phase = 'busy';
      movable = null;
      feedback = { kind: 'good', text: `✓ ${m.san}! Correct — keep going…` };
      setTimeout(() => {
        if (loadedId !== x.id) return;
        const after = playUci(fen, reply!);
        if (!after) return finish();
        play(sanSound(uciToSan(fen, reply!)));
        fen = after;
        lastMove = uciSquares(reply!);
        stepFen = after;
        stepLast = uciSquares(reply!);
        step++;
        if (step >= x.solutionLineUci.length) return finish();
        phase = 'solving';
        movable = x.userColor;
        hintLevel = 0;
        shapes = [];
      }, 550);
    } else finish(m.san);
  }

  async function finish(lastSan?: string) {
    if (!d) return;
    phase = 'solved';
    movable = null;
    const result = failed ? 'failed' : usedHint ? 'hinted' : 'solved';
    play('success');
    const best = d.bestMoveSan;
    feedback = altSolved
      ? { kind: 'success', text: `Good! ${lastSan} works, though ${best} is even stronger — want to find it?` }
      : { kind: 'success', text: result === 'solved' ? 'Solved on the first try! 🎉' : 'Solved — with a little help. It will come back tomorrow.' };
    const r = await api.post(`/drills/${d.id}/attempt`, { result });
    outcome = { result, intervalDays: r.intervalDays };
    sessionDone++;
    refreshDue();
  }

  function hint() {
    if (!d || phase !== 'solving') return;
    hintLevel++;
    usedHint = true;
    const exp = d.solutionLineUci[step];
    if (hintLevel === 1) feedback = { kind: 'info', text: `💡 ${d.hint}` };
    else if (hintLevel === 2) {
      shapes = [{ orig: exp.slice(0, 2) as never, brush: 'yellow' }];
      feedback = { kind: 'info', text: 'The glowing piece is the one to move.' };
    } else {
      shapes = [arrow(exp, 'green')];
      feedback = { kind: 'info', text: `Solution: ${pvToSan(stepFen, d.solutionLineUci.slice(step), 7).join(' ')}` };
    }
  }

  async function askWhy() {
    if (!d) return;
    coachWhy = { loading: true };
    const r = await api.post('/coach/explain', { gameId: d.gameId, ply: d.ply });
    coachWhy = { loading: false, text: r.text };
  }

  const next = () => {
    if (!drills.length) return;
    idx = (idx + 1) % drills.length;
    if (drills.length === 1) start(drills[0]);
  };
  const retryBest = () => d && start(d);
  const toggleSev = (s: string) => {
    const n = new Set(severity);
    n.has(s) ? n.delete(s) : n.add(s);
    severity = n;
    idx = 0;
  };

  const opp = $derived(d ? d.game[d.userColor === 'white' ? 'black' : 'white'] : null);
  const tcText = (tc: string) => {
    const [b, i] = tc.split('+');
    return `${Number(b) / 60}+${i ?? 0}`;
  };
  const feedbackCls = {
    info: 'bg-[#302e2b] text-[#d6d4d1]',
    good: 'bg-[#81b64c]/15 text-[#a6d36f]',
    success: 'bg-[#81b64c]/20 text-[#b9e08a]',
    bad: 'bg-[#ca3431]/15 text-[#ff8a7a]',
    warn: 'bg-[#e58f2a]/15 text-[#f2b15f]',
  };
  const dueTotal = $derived(Math.max(stats.due, sessionDone));
</script>

<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 max-sm:gap-2 lg:grid-cols-[minmax(0,1fr)_420px]">
  <section class="mx-auto w-full" style="max-width:min(100%, max(280px, calc(100dvh - 170px)))">
    {#if d}
      <div class="mb-2 flex items-center gap-2 text-sm text-[#bababa]">
        <span class="font-semibold text-white">{d.userColor === 'white' ? 'White' : 'Black'} to move</span>
        <span class="text-[#6f6d6a]">·</span>
        <span>{phase === 'intro' ? 'Watch your opponent’s move…' : phase === 'solved' ? 'Solved' : 'Find the best move'}</span>
      </div>
      <Board {fen} orientation={d.userColor} {lastMove} movableColor={movable} {shapes} {onMove} {shake} />
      <div class="mt-3 flex justify-center max-lg:hidden"><BoardThemePicker /></div>
    {:else}
      <div class="card flex aspect-square flex-col items-center justify-center gap-3 p-10 text-center text-[#8b8987]">
        <div class="text-5xl">🎯</div>
        {#if !loaded}Loading drills…
        {:else if stats.total === 0 && status === 'due'}
          <p class="text-lg text-white">Nothing due right now.</p>
          <p>All caught up! Switch the status filter to <b>All</b> or analyze more games to create new drills.</p>
          <button class="btn" onclick={() => ((status = ''), load())}>Show all drills</button>
        {:else}
          No drills match these filters.
        {/if}
      </div>
    {/if}
  </section>

  <!-- small screens show the drill and its buttons first (under the board), then title, progress and queue -->
  <aside class="card flex flex-col gap-3 p-4 max-sm:p-3">
    <div class="flex items-center gap-2 max-lg:order-1">
      <h1 class="text-lg font-bold text-white">Learn from Mistakes</h1>
      <button class="btn ml-auto px-2.5 py-1 text-xs" onclick={() => (showFilters = !showFilters)}>⚲ Filters</button>
    </div>
    <div class="max-lg:order-1">
      <div class="tabular mb-1 flex justify-between text-xs text-[#8b8987]">
        <span>{sessionDone} / {dueTotal} due today</span>
        <span>{stats.mastered} mastered · {stats.struggling} struggling · {stats.total} total</span>
      </div>
      <div class="h-2 overflow-hidden rounded bg-[#161512]">
        <div class="h-full rounded bg-[#81b64c] transition-all" style="width:{dueTotal ? (sessionDone / dueTotal) * 100 : 0}%"></div>
      </div>
    </div>

    {#if showFilters || gameFilter}
      <div class="space-y-2 rounded-lg bg-[#161512] p-3 text-sm max-lg:order-1">
        {#if gameFilter}<div class="text-xs text-[#a6d36f]">Showing mistakes from one game · <a class="underline" href="#/learn">all games</a></div>{/if}
        <div class="flex flex-wrap gap-1.5">
          {#each ['blunder', 'miss', 'mistake'] as s}
            <button class="chip {severity.has(s) ? 'on' : ''}" onclick={() => toggleSev(s)}>{CLASS_META[s as 'miss'].symbol} {CLASS_META[s as 'miss'].label}{s === 'miss' ? 'es' : 's'}</button>
          {/each}
        </div>
        <div class="grid grid-cols-2 gap-2">
          <select class="input" bind:value={theme} onchange={() => (idx = 0)} aria-label="Theme">
            <option value="">All themes</option><option value="hanging">Hanging pieces</option><option value="tactics">Missed tactics</option>
            <option value="opening">Opening</option><option value="endgame">Endgame</option><option value="time">Time trouble</option>
          </select>
          <select class="input" bind:value={status} onchange={load} aria-label="Status">
            <option value="due">Due today</option><option value="new">New</option><option value="struggling">Struggling</option><option value="mastered">Mastered</option><option value="">All</option>
          </select>
        </div>
        <input class="input w-full" bind:value={opening} placeholder="Opening (e.g. Sicilian)" oninput={() => (idx = 0)} />
      </div>
    {/if}

    {#if d && opp}
      <div class="rounded-lg border border-[#2a2825] bg-[#161512] p-3 text-sm">
        <div class="flex flex-wrap items-center gap-x-2 text-[#8b8987]">
          <span>vs <b class="text-white">{opp.username}</b> ({opp.rating})</span>
          <span>·</span><span class="capitalize">{d.game.timeClass} {tcText(d.game.timeControl)}</span>
          <span>·</span><span>Move {d.moveNumber}</span>
          <span class="ml-auto text-xs">{new Date(d.game.endTime).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        </div>
        <div class="mt-1.5 flex items-center gap-2 text-[0.95rem] text-[#e8e6e3]">
          <ClassIcon c={d.classification} size={20} />
          <span>You played <b>{d.playedMoveSan}</b> ({CLASS_META[d.classification].symbol}). <b class="text-white">Find a better move!</b></span>
        </div>
        {#if d.openingName}<div class="mt-1 truncate text-xs text-[#6f6d6a]">{d.openingName}</div>{/if}
      </div>

      {#if feedback}
        <div class="rounded-lg px-3 py-2.5 text-sm font-semibold max-lg:-order-1 {feedbackCls[feedback.kind]}">{feedback.text}</div>
      {/if}

      {#if phase !== 'solved'}
        <div class="grid grid-cols-3 gap-2 max-lg:-order-2">
          <button class="btn {hintLevel >= 1 ? 'ring-1 ring-[#f7c631]' : ''}" onclick={hint} disabled={phase !== 'solving' || hintLevel >= 1}>💡 Coach hint</button>
          <button class="btn {hintLevel >= 2 ? 'ring-1 ring-[#f7c631]' : ''}" onclick={hint} disabled={phase !== 'solving' || hintLevel !== 1}>◎ Highlight piece</button>
          <button class="btn {hintLevel >= 3 ? 'ring-1 ring-[#f7c631]' : ''}" onclick={hint} disabled={phase !== 'solving' || hintLevel !== 2}>★ Show solution</button>
        </div>
        <div class="flex gap-2 text-xs text-[#6f6d6a]">
          <span>Hint ladder: nudge → piece → solution. Using hints keeps the card in tomorrow's queue.</span>
        </div>
      {:else}
        <CoachBubble loading={coachWhy?.loading}>
          {#if coachWhy?.text}{coachWhy.text}{:else}{d.explanation}{/if}
          <p class="mt-1 text-sm"><b class="text-[#5d8a35]">Best line:</b> {pvToSan(d.fenToSolve, d.solutionLineUci, 7).join(' ')}</p>
          {#if d.motifs.length}
            <div class="mt-1 flex flex-wrap gap-1">{#each d.motifs as m}<span class="rounded bg-[#312e2b]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#5b5855]">{MOTIF_LABEL[m]}</span>{/each}</div>
          {/if}
        </CoachBubble>
        {#if outcome}
          <div class="tabular rounded-lg bg-[#161512] px-3 py-2 text-sm text-[#bababa]">
            {outcome.result === 'solved' ? '✓ Clean solve' : outcome.result === 'hinted' ? '◐ Solved with hints' : '✕ Needed retries'} · next review in
            <b class="text-white">{outcome.intervalDays} day{outcome.intervalDays === 1 ? '' : 's'}</b>
          </div>
        {/if}
        <div class="grid grid-cols-2 gap-2 max-lg:-order-2">
          {#if altSolved}<button class="btn" onclick={retryBest}>Find {d.bestMoveSan}</button>{/if}
          <button class="btn" onclick={askWhy} disabled={coachWhy?.loading} title={PROVIDER_LABEL[app.settings?.coachProvider ?? 'rule']}>🗨 Ask coach why</button>
          <a class="btn" href="#/review/{d.gameId}?ply={d.ply}">Open in review</a>
          <button class="btn btn-primary col-span-2 py-2.5" onclick={next}>Next drill →</button>
        </div>
      {/if}
      {#if phase !== 'solved'}
        <button class="text-left text-xs text-[#8b8987] hover:text-white" onclick={next}>Skip this one →</button>
      {/if}

      <div class="border-t border-[#2a2825] pt-2 max-lg:order-1">
        <div class="mb-1 text-xs font-semibold tracking-wide text-[#8b8987] uppercase">Queue ({drills.length})</div>
        <div class="max-h-48 space-y-0.5 overflow-y-auto">
          {#each drills as q, k (q.id)}
            {@const o = q.game[q.userColor === 'white' ? 'black' : 'white']}
            <button class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-white/5 {k === idx ? 'bg-[#302e2b] text-white' : 'text-[#bababa]'}" onclick={() => (idx = k)}>
              <ClassIcon c={q.classification} size={16} />
              <span class="font-semibold">{q.playedMoveSan}</span>
              <span class="truncate text-[#8b8987]">vs {o.username} · move {q.moveNumber}</span>
              <span class="ml-auto text-[10px] tracking-wide uppercase {q.status === 'struggling' ? 'text-[#ff8a7a]' : q.status === 'mastered' ? 'text-[#a6d36f]' : 'text-[#6f6d6a]'}">{q.status}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}
  </aside>
</div>
