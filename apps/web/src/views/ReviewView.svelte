<script lang="ts">
  import {
    CLASS_META,
    type EngineLine,
    type GameAnalysis,
    type GameRecord,
    type MoveClassification,
    MOTIF_LABEL,
    type ParsedPly,
    type PlyAnalysis,
    parseGames,
    playUci,
    posFromFen,
    uciToSan,
  } from '@ca/core';
  import type { DrawShape } from 'chessground/draw';
  import { onDestroy, onMount, tick } from 'svelte';
  import BoardThemePicker from '../components/BoardThemePicker.svelte';
  import ClassIcon from '../components/ClassIcon.svelte';
  import ClassificationTable from '../components/ClassificationTable.svelte';
  import CoachBubble from '../components/CoachBubble.svelte';
  import EvalBar from '../components/EvalBar.svelte';
  import EvalGraph from '../components/EvalGraph.svelte';
  import MoveList from '../components/MoveList.svelte';
  import PlayerBar from '../components/PlayerBar.svelte';
  import { api } from '../lib/api';
  import { badgeSvg, boardMove, evalText, uciSquares, whiteWin } from '../lib/chess';
  import Board from '../lib/chessground/Board.svelte';
  import { play, sanSound } from '../lib/sound';
  import { app, go, PROVIDER_LABEL } from '../lib/stores/app.svelte';
  import { live, onWs, sendWs } from '../lib/stores/ws.svelte';

  let { id }: { id?: string } = $props();

  let game = $state<GameRecord | null>(null);
  let analysis = $state<GameAnalysis | null>(null);
  let startFen = $state('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  let rawPlies = $state<ParsedPly[]>([]);
  let ply = $state(0);
  let mode = $state<'summary' | 'review'>('summary');
  let orientation = $state<'white' | 'black'>('white');
  let autoplay = $state<ReturnType<typeof setInterval> | null>(null);
  let drillCount = $state(0);
  let notFound = $state(false);
  let explain = $state<{ ply: number; text: string; provider: string; loading: boolean; error?: string } | null>(null);
  let summaryAi = $state<{ text: string; loading: boolean; provider: string } | null>(null);
  // `best`: the board shows the engine's move in place of the one played at fromPly
  let sandbox = $state<{ fen: string; moves: string[]; lastMove: string[]; fromPly: number; best?: boolean } | null>(null);
  let liveLines = $state<EngineLine[]>([]);
  let liveId = 0;

  async function load() {
    if (!id) return;
    try {
      const r = await api.get(`/games/${id}`);
      game = r.game;
      analysis = r.analysis;
      const [pg] = parseGames(r.game.pgn);
      startFen = pg?.startFen ?? startFen;
      rawPlies = pg?.plies ?? [];
      orientation = r.game.userColor ?? 'white';
      drillCount = r.analysis ? (await api.get(`/drills?gameId=${id}`)).drills.length : 0;
      const q = Number(app.route.query.ply);
      if (q) {
        ply = q;
        mode = 'review';
      }
    } catch {
      notFound = true;
    }
  }

  let off: (() => void) | undefined;
  onMount(() => {
    load();
    off = onWs((m) => {
      if (m.type === 'analysis:done' && m.gameId === id) load();
      if (m.type === 'analysis:live-eval' && m.id === liveId) liveLines = m.lines;
    });
    window.addEventListener('keydown', onKey);
  });
  onDestroy(() => {
    off?.();
    window.removeEventListener('keydown', onKey);
    if (autoplay) clearInterval(autoplay);
  });

  const plies = $derived<(ParsedPly & Partial<PlyAnalysis>)[]>(analysis?.plies ?? rawPlies);
  const cur = $derived(ply > 0 ? plies[ply - 1] : null);
  const fen = $derived(sandbox?.fen ?? (cur ? cur.fenAfter : startFen));
  const lastMove = $derived(sandbox?.lastMove ?? (cur ? uciSquares(cur.uci) : null));

  // Eval shown on the bar (White's perspective)
  const barEval = $derived.by(() => {
    if (sandbox?.best) {
      const l = cur?.topLines?.[0];
      const sign = cur?.color === 'white' ? 1 : -1;
      return { cp: l?.cp !== undefined ? l.cp * sign : undefined, mate: l?.mate !== undefined ? l.mate * sign : undefined };
    }
    if (sandbox) {
      const l = liveLines[0];
      if (!l) return { cp: undefined as number | undefined, mate: undefined as number | undefined };
      const sign = sandbox.fen.split(' ')[1] === 'w' ? 1 : -1;
      return { cp: l.cp !== undefined ? l.cp * sign : undefined, mate: l.mate !== undefined ? l.mate * sign : undefined };
    }
    if (cur) return { cp: cur.evalCp, mate: cur.evalMate };
    return { cp: analysis?.initialEval.cp ?? 20, mate: analysis?.initialEval.mate };
  });

  const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
  const shapes = $derived.by<DrawShape[]>(() => {
    const s: DrawShape[] = [];
    if (sandbox?.best) return sandbox.moves.length ? [{ orig: sandbox.lastMove[1] as never, customSvg: { html: badgeSvg('best'), center: 'orig' } }] : s;
    if (sandbox) {
      if (liveLines[0]?.pv[0]) s.push({ orig: liveLines[0].pv[0].slice(0, 2) as never, dest: liveLines[0].pv[0].slice(2, 4) as never, brush: 'blue' });
      return s;
    }
    if (!cur?.classification) return s;
    const [, dest] = uciSquares(cur.uci);
    if (BAD.has(cur.classification) && cur.bestMoveUci && cur.bestMoveUci !== cur.uci) {
      const [o, d] = uciSquares(cur.bestMoveUci);
      s.push({ orig: o as never, dest: d as never, brush: 'green' });
    }
    if (['mistake', 'miss', 'blunder'].includes(cur.classification) && cur.replyLine?.pv[0]) {
      const [o, d] = uciSquares(cur.replyLine.pv[0]);
      s.push({ orig: o as never, dest: d as never, brush: 'red', modifiers: { lineWidth: 8 } });
    }
    s.push({ orig: dest as never, customSvg: { html: badgeSvg(cur.classification), center: 'orig' } });
    return s;
  });

  // Material balance from the board
  const material = $derived.by(() => {
    const board = posFromFen(fen).board;
    const START: Record<string, number> = { pawn: 8, knight: 2, bishop: 2, rook: 2, queen: 1 };
    const GLYPH: Record<string, string> = { pawn: '♟', knight: '♞', bishop: '♝', rook: '♜', queen: '♛' };
    const VAL: Record<string, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9 };
    const side = (c: 'white' | 'black') => {
      // pieces of the *opponent* this side has captured
      const opp = c === 'white' ? 'black' : 'white';
      let pieces = '';
      let pts = 0;
      for (const r of ['queen', 'rook', 'bishop', 'knight', 'pawn']) {
        const missing = Math.max(0, START[r] - board.pieces(opp, r as never).size());
        pieces += GLYPH[r].repeat(missing);
        pts += missing * VAL[r];
      }
      return { pieces, pts };
    };
    const w = side('white');
    const b = side('black');
    return { white: { pieces: w.pieces, diff: w.pts - b.pts }, black: { pieces: b.pieces, diff: b.pts - w.pts } };
  });

  const baseClock = $derived(Number(game?.timeControl.split('+')[0]) || undefined);
  function clockFor(c: 'white' | 'black') {
    for (let k = Math.min(ply, plies.length) - 1; k >= 0; k--) if (plies[k].color === c && plies[k].clockSec !== undefined) return plies[k].clockSec;
    return plies.some((p) => p.clockSec !== undefined) ? baseClock : undefined;
  }

  function goTo(n: number, sound = true) {
    if (matchMedia('(width < 64rem)').matches) tick().then(() => window.scrollTo(0, 0)); // one column: bring the board back into view
    sandbox = null;
    liveLines = [];
    const next = Math.max(0, Math.min(plies.length, n));
    if (sound && next === ply + 1 && plies[next - 1]) play(plies[next - 1].classification === 'blunder' ? 'blunder' : sanSound(plies[next - 1].san));
    ply = next;
    if (n > 0 && mode === 'summary' && analysis) mode = 'review';
  }

  const back = () => goTo(sandbox ? sandbox.fromPly : ply - 1);
  const resume = () => goTo(sandbox!.fromPly, false);
  const canShowBest = $derived(!!cur?.bestMoveUci && cur.bestMoveUci !== cur.uci && (!sandbox || !!sandbox.best));

  /** Takes the played move back, then plays the best one on the board. */
  function showBest() {
    if (sandbox?.best) return resume();
    if (!canShowBest || !cur?.bestMoveUci) return;
    if (autoplay) toggleAutoplay();
    const { fenBefore, bestMoveUci, ply: at } = cur;
    const [orig, dest] = uciSquares(bestMoveUci);
    sandbox = { fen: fenBefore, moves: [], lastMove: at > 1 ? uciSquares(plies[at - 2].uci) : [], fromPly: at, best: true };
    setTimeout(() => {
      if (!sandbox?.best || sandbox.moves.length || sandbox.fromPly !== at) return; // the user moved on
      const san = uciToSan(fenBefore, bestMoveUci);
      play(sanSound(san));
      sandbox = { fen: playUci(fenBefore, bestMoveUci) ?? fenBefore, moves: [san], lastMove: [orig, dest], fromPly: at, best: true };
    }, 350);
  }

  function toggleAutoplay() {
    if (autoplay) {
      clearInterval(autoplay);
      autoplay = null;
      return;
    }
    if (ply >= plies.length) goTo(0, false);
    autoplay = setInterval(() => {
      if (ply >= plies.length) return toggleAutoplay();
      goTo(ply + 1);
    }, 900);
  }

  function onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input,textarea,select')) return;
    const k = e.key;
    if (k === 'ArrowRight') goTo(ply + 1);
    else if (k === 'ArrowLeft') back();
    else if (k === 'ArrowUp') goTo(0);
    else if (k === 'ArrowDown') goTo(plies.length);
    else if (k === ' ') toggleAutoplay();
    else if (k === 'f') orientation = orientation === 'white' ? 'black' : 'white';
    else if (k === 'b') showBest();
    else if (k === 'e') runExplain();
    else if (k === 'Escape' && sandbox) resume();
    else return;
    e.preventDefault();
  }

  function onBoardMove(orig: string, dest: string) {
    const m = boardMove(fen, orig, dest);
    const next = plies[ply];
    if (!sandbox && next && next.uci === m.uci) return goTo(ply + 1); // played the game move: just step
    play(sanSound(m.san));
    sandbox = { fen: m.fenAfter, moves: [...(sandbox?.moves ?? []), m.san], lastMove: [orig, dest], fromPly: sandbox?.fromPly ?? ply };
    liveLines = [];
    sendWs({ type: 'live-eval', fen: m.fenAfter, id: ++liveId, depth: 20 });
    mode = 'review';
  }

  async function runExplain() {
    if (!cur?.classification || !game) return;
    const p = cur.ply;
    explain = { ply: p, text: '', provider: app.settings?.coachProvider ?? 'rule', loading: true };
    const r = await api.post('/coach/explain', { gameId: game.id, ply: p });
    if (explain?.ply === p) explain = { ply: p, text: r.text, provider: r.provider, loading: false, error: r.error };
  }

  async function aiSummary() {
    if (!game) return;
    summaryAi = { text: '', loading: true, provider: app.settings?.coachProvider ?? 'rule' };
    const r = await api.post('/coach/summary', { gameId: game.id });
    summaryAi = { text: r.text, loading: false, provider: r.provider };
  }

  async function analyzeNow() {
    if (game) await api.post('/analysis/batch', { gameIds: [game.id] });
  }

  const moveLabel = (p: ParsedPly) => `${Math.ceil(p.ply / 2)}${p.color === 'white' ? '.' : '...'} ${p.san}`;
  const graphPoints = $derived(
    analysis
      ? [
          { win: whiteWin(analysis.initialEval.cp, analysis.initialEval.mate), label: 'Start' },
          ...analysis.plies.map((p) => ({ win: p.whiteWinPct, c: p.classification, label: `${moveLabel(p)}  ${evalText(p.evalCp, p.evalMate)}` })),
        ]
      : [],
  );
  const topName = $derived(orientation === 'white' ? 'black' : 'white');
  const bottomName = $derived(orientation);
  const progress = $derived(live.progress?.current?.gameId === game?.id ? live.progress?.current : null);
  const isQueued = $derived(game && (live.progress?.queued.includes(game.id) || progress));
  const meta = (c?: MoveClassification) => (c ? CLASS_META[c] : null);
  const accColor = (a: number) => (a >= 90 ? '#22c55e' : a >= 80 ? '#84cc16' : a >= 70 ? '#f5b301' : a >= 60 ? '#fb923c' : '#ef4444');
  const turnText = (f: string) => (f.split(' ')[1] === 'w' ? 'White' : 'Black');
</script>

{#if notFound}
  <div class="card p-10 text-center text-[#8b8987]">Game not found. <a class="text-[#81b64c]" href="#/games">Back to games</a></div>
{:else if !id}
  <div class="card p-10 text-center text-[#8b8987]">Pick a game to review from <a class="text-[#81b64c]" href="#/games">your games</a>.</div>
{:else if game}
  <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 max-sm:gap-2 lg:grid-cols-[minmax(0,1fr)_420px]">
    <!-- Board column -->
    <section class="mx-auto w-full" style="max-width:min(100%, max(280px, calc(100dvh - 200px)))">
      <PlayerBar name={game[topName].username} rating={game[topName].rating} clock={clockFor(topName)} material={material[topName]} color={topName} isUser={game.userColor === topName} />
      <div class="flex gap-2 max-sm:gap-1.5">
        <div class="shrink-0"><EvalBar cp={barEval.cp} mate={barEval.mate} {orientation} /></div>
        <div class="min-w-0 flex-1">
          <Board {fen} {orientation} {lastMove} movableColor="both" {shapes} onMove={onBoardMove} onWheel={(d) => goTo((sandbox ? sandbox.fromPly : ply) + d)} />
        </div>
      </div>
      <PlayerBar name={game[bottomName].username} rating={game[bottomName].rating} clock={clockFor(bottomName)} material={material[bottomName]} color={bottomName} isUser={game.userColor === bottomName} />
      <div class="mt-2 flex justify-center {mode === 'review' ? 'max-lg:hidden' : ''}"><BoardThemePicker /></div>
      <p class="mt-1 text-center text-xs text-[#6f6d6a] max-lg:hidden">← → step · ↑ ↓ start/end · space autoplay · f flip · b best move · e explain · scroll over board · drag a piece to explore</p>
    </section>

    <!-- Side panel -->
    <aside class="card review-panel flex flex-col gap-3 p-4 max-sm:p-3">
      <div class="flex items-center gap-2">
        <h1 class="title-grad text-xl font-extrabold whitespace-nowrap">{mode === 'summary' ? 'Game Review' : 'Review'}</h1>
        <span class="truncate text-xs text-[#8b8987]">{game.openingName ?? ''}</span>
        {#if analysis}
          <div class="ml-auto flex rounded-lg bg-[#161512] p-0.5 text-xs font-semibold">
            <button class="rounded-md px-2.5 py-1 {mode === 'summary' ? 'bg-[#81b64c] text-white shadow' : 'text-[#bababa] hover:text-white'}" onclick={() => ((mode = 'summary'), (sandbox = null))}>Summary</button>
            <button class="rounded-md px-2.5 py-1 {mode === 'review' ? 'bg-[#81b64c] text-white shadow' : 'text-[#bababa] hover:text-white'}" onclick={() => (mode = 'review')}>Moves</button>
          </div>
        {/if}
      </div>

      {#if !analysis}
        <CoachBubble>
          {#if isQueued}
            Analyzing with Stockfish… {progress ? `${progress.done} / ${progress.total} positions` : 'queued'}
            <div class="mt-2 h-1.5 overflow-hidden rounded bg-[#e2e0dd]"><div class="h-full bg-[#81b64c] transition-all" style="width:{progress ? (progress.done / progress.total) * 100 : 3}%"></div></div>
          {:else}
            This game hasn't been analyzed yet. Run a two-pass Stockfish review to get accuracy, move classifications and coaching.
          {/if}
        </CoachBubble>
        {#if !isQueued}<button class="btn btn-primary py-2.5" onclick={analyzeNow}>⚡ Analyze game (depth {app.settings?.depth ?? 16})</button>{/if}
        <MoveList moves={rawPlies.map((p) => ({ san: p.san }))} current={ply} onSelect={(n) => goTo(n)} />
      {:else if mode === 'summary'}
        <CoachBubble loading={summaryAi?.loading}>
          {summaryAi?.text || analysis.coachSummary || analysis.ruleSummary}
          {#if !summaryAi && !analysis.coachSummary && app.settings?.coachProvider !== 'rule'}
            <button class="mt-1.5 block text-xs font-semibold text-[#5d8a35] hover:underline" onclick={aiSummary}>✦ Ask {PROVIDER_LABEL[app.settings?.coachProvider ?? 'rule']} for a deeper takeaway</button>
          {/if}
        </CoachBubble>
        <EvalGraph points={graphPoints} current={ply} onSelect={(i) => goTo(i, false)} />
        <div class="grid grid-cols-[1fr_3rem_2rem_3rem] items-end text-center">
          <span></span>
          <span class="truncate text-xs font-semibold text-[#d6d4d1]">{game.white.username}</span>
          <span></span>
          <span class="truncate text-xs font-semibold text-[#d6d4d1]">{game.black.username}</span>
        </div>
        <div class="tabular grid grid-cols-[1fr_auto_auto] items-center gap-3">
          <span class="font-bold text-white">Accuracy</span>
          <span class="tile tile-w text-xl" style="--g:{accColor(analysis.whiteAccuracy)}">{analysis.whiteAccuracy.toFixed(1)}</span>
          <span class="tile tile-b text-xl" style="--g:{accColor(analysis.blackAccuracy)}">{analysis.blackAccuracy.toFixed(1)}</span>
        </div>
        <div class="rounded-lg bg-black/20 px-2 py-2">
          <ClassificationTable white={analysis.counts.white} black={analysis.counts.black} />
        </div>
        <div class="tabular grid grid-cols-[1fr_auto_auto] items-center gap-3">
          <span class="font-bold text-white">Game Rating</span>
          <span class="tile tile-w text-lg" style="--g:#f5b301">{analysis.whiteEstRating}</span>
          <span class="tile tile-b text-lg" style="--g:#f5b301">{analysis.blackEstRating}</span>
        </div>
        <div class="grid grid-cols-[1fr_4.5rem_4.5rem] gap-y-1.5 text-sm">
          {#each ['opening', 'middlegame', 'endgame'] as ph}
            <span class="font-semibold text-white capitalize">{ph}</span>
            {#each ['white', 'black'] as c}
              {@const st = analysis.phaseStats[c as 'white'][ph as 'opening']}
              <span class="flex justify-center" title={st.accuracy !== null ? `${st.accuracy}% over ${st.moves} moves` : 'not reached'}>
                {#if st.classification}<ClassIcon c={st.classification} size={22} />{:else}<span class="text-[#4b4847]">—</span>{/if}
              </span>
            {/each}
          {/each}
        </div>
        <button class="btn btn-primary mt-1 py-3 text-base" onclick={() => goTo(1)}>Start Review</button>
        {#if drillCount}
          <a class="btn btn-hot py-2.5" href="#/learn?game={game.id}">🎯 Practice Mistakes ({drillCount})</a>
        {/if}
        {#if !__BROWSER_BACKEND__}<a class="btn btn-cool py-2.5" href="#/chat?game={game.id}">💬 Chat with the coach about this game</a>{/if}
      {:else}
        <!-- Fixed height so Next / the move list never jump between moves. Small screens put the buttons first, right under the board. -->
        <div class="max-lg:-order-1 lg:h-[208px] lg:overflow-y-auto lg:pr-1">
        {#if sandbox && !sandbox.best}
          <div class="rounded-lg border border-[#5c8bb0]/40 bg-[#5c8bb0]/10 p-3 text-sm">
            <div class="mb-1 flex items-center justify-between">
              <span class="font-bold text-[#9cc3e6]">Exploring a variation</span>
              <button class="btn px-2 py-1 text-xs" onclick={resume}>↩ Back to game (Esc)</button>
            </div>
            <div class="text-[#d6d4d1]">{sandbox.moves.join(' ')}</div>
          </div>
          <div class="rounded-lg bg-[#161512] p-2">
            <div class="mb-1 flex justify-between px-1 text-xs text-[#8b8987]"><span>Stockfish · {turnText(sandbox.fen)} to move</span><span>depth {liveLines[0]?.depth ?? '…'}</span></div>
            {#each liveLines as l}
              {@const sign = sandbox.fen.split(' ')[1] === 'w' ? 1 : -1}
              <div class="tabular flex items-baseline gap-2 truncate px-1 py-0.5 text-sm">
                <span class="w-14 shrink-0 rounded bg-[#302e2b] px-1 text-center font-bold text-white">{evalText(l.cp !== undefined ? l.cp * sign : undefined, l.mate !== undefined ? l.mate * sign : undefined)}</span>
                <span class="truncate text-[#bababa]">{l.pvSan?.join(' ')}</span>
              </div>
            {:else}
              <div class="px-1 py-2 text-sm text-[#8b8987]">Thinking…</div>
            {/each}
          </div>
        {:else if cur?.classification}
          {@const best = !!sandbox?.best}
          {@const m = meta(best ? 'best' : cur.classification)!}
          <CoachBubble tone={m.color} loading={explain?.ply === cur.ply && explain.loading}>
            <div class="mb-1 flex items-center gap-2">
              <ClassIcon c={best ? 'best' : cur.classification} size={20} />
              <span class="font-bold" style="color:{m.color === '#f7c631' ? '#b8900f' : m.color}">{#if best}{cur.bestMoveSan} is best{:else}{cur.san} is {['inaccuracy', 'excellent'].includes(cur.classification) ? 'an' : 'a'} {m.label.toLowerCase()} move{/if}</span>
              <span class="tabular ml-auto rounded bg-[#312e2b] px-1.5 py-0.5 text-xs font-bold text-white">{evalText(barEval.cp, barEval.mate)}</span>
            </div>
            {#if best}<p class="mb-1 text-sm"><b class="text-[#5d8a35]">Best line:</b> {cur.topLines?.[0]?.pvSan?.slice(0, 6).join(' ')}</p>{/if}
            <p>{explain?.ply === cur.ply && explain.text ? explain.text : cur.llmExplanation ?? cur.ruleExplanation}</p>
            {#if explain?.ply === cur.ply && !explain.loading}
              <p class="mt-1 text-[11px] text-[#8b8987]">— {PROVIDER_LABEL[explain.provider as 'rule'] ?? explain.provider}{explain.error ? ` (fallback: ${explain.error.slice(0, 80)})` : ''}</p>
            {/if}
            {#if cur.motifs?.length && !best}
              <div class="mt-1.5 flex flex-wrap gap-1">
                {#each cur.motifs as mo}<span class="rounded-full bg-[#7c3aed]/15 px-2 py-0.5 text-[11px] font-bold text-[#6d28d9]">{MOTIF_LABEL[mo]}</span>{/each}
              </div>
            {/if}
          </CoachBubble>
        {:else}
          <CoachBubble>
            {#if ply === 0}Starting position. Press → or Start to step through the game.{:else}{cur?.san}{/if}
          </CoachBubble>
        {/if}
        </div>
        <div class="grid gap-2 whitespace-nowrap max-sm:gap-1.5 max-sm:[&_.btn]:px-2.5 max-lg:-order-2 max-lg:grid-cols-[auto_1fr_1fr_1fr] lg:grid-cols-3">
          <button class="btn lg:hidden!" aria-label="Back one move" onclick={back}>◀</button>
          <button class="btn btn-warm" onclick={runExplain} disabled={(sandbox && !sandbox.best) || !cur?.classification}>💡 Explain</button>
          <button class="btn btn-cool {sandbox?.best ? 'ring-2 ring-white' : ''}" aria-pressed={!!sandbox?.best} onclick={showBest} disabled={!canShowBest} title={cur?.bestMoveUci === cur?.uci && cur ? 'This was the best move' : undefined}>★ Best</button>
          {#if sandbox?.best}
            <button class="btn btn-primary" onclick={resume}>▶ Resume</button>
          {:else}
            <button class="btn btn-primary" onclick={() => goTo(ply + 1)} disabled={ply >= plies.length}>Next →</button>
          {/if}
        </div>
        <MoveList moves={plies.map((p) => ({ san: p.san, c: p.classification }))} current={sandbox ? sandbox.fromPly : ply} variation={sandbox?.best ? sandbox.moves[0] : undefined} onSelect={(n) => goTo(n)} />
        <EvalGraph points={graphPoints} current={sandbox ? sandbox.fromPly : ply} onSelect={(i) => goTo(i, false)} height={64} />
        {#if drillCount}
          <a class="btn btn-hot py-2" href="#/learn?game={game.id}">🎯 Practice Mistakes ({drillCount})</a>
        {/if}
      {/if}

      <div class="grid grid-cols-6 gap-1.5">
        <button class="btn" aria-label="First move" onclick={() => goTo(0)}>⏮</button>
        <button class="btn" aria-label="Previous move" onclick={back}>◀</button>
        <button class="btn" aria-label="Autoplay" onclick={toggleAutoplay}>{autoplay ? '❚❚' : '▶'}</button>
        <button class="btn" aria-label="Next move" onclick={() => goTo(ply + 1)}>▶|</button>
        <button class="btn" aria-label="Last move" onclick={() => goTo(plies.length)}>⏭</button>
        <button class="btn" aria-label="Flip board" onclick={() => (orientation = orientation === 'white' ? 'black' : 'white')}>↺</button>
      </div>
    </aside>
  </div>
{/if}
