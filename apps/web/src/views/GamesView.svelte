<script lang="ts">
  import type { GameRecord } from '@ca/core';
  import { onMount } from 'svelte';
  import ClassIcon from '../components/ClassIcon.svelte';
  import { api } from '../lib/api';
  import { app, go, loadSettings } from '../lib/stores/app.svelte';
  import { live, onWs } from '../lib/stores/ws.svelte';

  let games = $state<GameRecord[]>([]);
  let total = $state(0);
  let loading = $state(true);
  let selected = $state<Set<string>>(new Set());
  let tcFilter = $state('');

  // import panel
  let tab = $state<'chesscom' | 'pgn' | 'url'>('chesscom');
  let username = $state('');
  let range = $state<'7d' | '30d' | 'month' | '3m' | 'custom'>('30d');
  let customMonths = $state(6);
  let timeClasses = $state<Set<string>>(new Set(['blitz', 'rapid']));
  let rated = $state<'all' | 'rated' | 'unrated'>('rated');
  let color = $state<'both' | 'white' | 'black'>('both');
  let result = $state<'all' | 'win' | 'loss' | 'draw'>('all');
  let busy = $state(false);
  let msg = $state<{ ok: boolean; text: string } | null>(null);
  let pgnText = $state('');
  let gameUrl = $state('');
  let openImport = $state(false); // small screens fold the import form away once there are games
  const foldImport = $derived(!openImport && (loading || total > 0));

  async function load() {
    const r = await api.get(`/games?limit=300${tcFilter ? `&timeClass=${tcFilter}` : ''}`);
    games = r.games;
    total = r.total;
    loading = false;
  }

  onMount(() => {
    load();
    let t: ReturnType<typeof setTimeout> | null = null;
    return onWs((m) => {
      if (m.type === 'analysis:done' || m.type === 'analysis:error' || m.type === 'analysis:progress') {
        t ??= setTimeout(() => ((t = null), load()), 400);
      }
    });
  });
  $effect(() => {
    if (app.settings && !username) username = app.settings.username;
  });

  async function sync() {
    busy = true;
    msg = null;
    const months = { '7d': 2, '30d': 2, month: 1, '3m': 3, custom: customMonths }[range];
    const sinceDays = range === '7d' ? 7 : range === '30d' ? 30 : undefined;
    try {
      const r = await api.post('/chesscom/sync', { username, months, sinceDays, timeClasses: [...timeClasses], rated, color, result });
      msg = { ok: true, text: `Imported ${r.inserted} new game${r.inserted === 1 ? '' : 's'}${r.skipped ? ` · ${r.skipped} already in your library` : ''}` };
      await loadSettings();
      await load();
    } catch (e) {
      msg = { ok: false, text: (e as Error).message };
    }
    busy = false;
  }

  async function importPgn(text: string) {
    busy = true;
    msg = null;
    try {
      const r = await api.post('/games/import-pgn', { pgn: text });
      msg = { ok: true, text: `Imported ${r.inserted} game${r.inserted === 1 ? '' : 's'}${r.skipped ? ` · ${r.skipped} duplicate` : ''}` };
      pgnText = '';
      await load();
    } catch (e) {
      msg = { ok: false, text: (e as Error).message };
    }
    busy = false;
  }

  async function importUrl() {
    busy = true;
    msg = null;
    try {
      const r = await api.post('/chesscom/game', { url: gameUrl });
      if (r.id) go(`/review/${r.id}`);
    } catch (e) {
      msg = { ok: false, text: (e as Error).message };
    }
    busy = false;
  }

  async function analyze(ids: string[]) {
    await api.post('/analysis/batch', { gameIds: ids });
    selected = new Set();
    await load();
  }

  const toggle = (id: string) => {
    const s = new Set(selected);
    s.has(id) ? s.delete(id) : s.add(id);
    selected = s;
  };
  const toggleTc = (tc: string) => {
    const s = new Set(timeClasses);
    s.has(tc) ? s.delete(tc) : s.add(tc);
    timeClasses = s;
  };
  const unanalyzed = $derived(games.filter((g) => g.analysisStatus === 'none' || g.analysisStatus === 'error'));

  const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient', 'draw']);
  function outcome(g: GameRecord) {
    if (!g.userColor) return { label: g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '½-½', cls: 'bg-[#302e2b] text-[#bababa]' };
    const r = g[g.userColor].result;
    if (r === 'win') return { label: 'Won', cls: 'bg-[#81b64c]/20 text-[#a6d36f]' };
    if (DRAWS.has(r)) return { label: 'Draw', cls: 'bg-[#8b8987]/20 text-[#bababa]' };
    return { label: 'Lost', cls: 'bg-[#ca3431]/20 text-[#ff8a7a]' };
  }
  const tcLabel = (g: GameRecord) => {
    const [b, i] = g.timeControl.split('+');
    if (g.timeClass === 'daily') return 'Daily';
    const mins = Number(b) / 60;
    return `${Number.isInteger(mins) ? mins : mins.toFixed(1)}${i && i !== '0' ? `+${i}` : '+0'}`;
  };
  const TC_ICON: Record<string, string> = { bullet: '•', blitz: '⚡', rapid: '◷', daily: '☀', classical: '♔' };
  const date = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const p = $derived(live.progress);
  const running = $derived(!!p && p.gamesTotal > 0 && p.gamesDone < p.gamesTotal);
  const eta = (s: number) => (s >= 60 ? `~${Math.floor(s / 60)}m ${s % 60}s left` : `~${s}s left`);
</script>

<div class="grid grid-cols-[minmax(0,1fr)] gap-4 max-sm:gap-2 lg:grid-cols-[360px_minmax(0,1fr)]">
  <!-- Import panel -->
  <section class="card h-fit p-4 max-sm:p-3">
    <div class="flex items-center justify-between">
      <h1 class="text-lg font-bold text-white">Import games</h1>
      {#if total > 0}<button class="btn btn-primary lg:hidden!" aria-expanded={!foldImport} onclick={() => (openImport = !openImport)}>{foldImport ? '+ Add games' : 'Close'}</button>{/if}
    </div>
    <div class="mt-3 {foldImport ? 'max-lg:hidden' : ''}">
    <div class="mb-4 grid grid-cols-3 gap-1 rounded-lg bg-[#161512] p-1 text-sm">
      {#each [['chesscom', 'Chess.com'], ['pgn', 'PGN'], ['url', 'Game URL']].filter(([k]) => !__BROWSER_BACKEND__ || k !== 'url') as [k, l]}
        <button class="rounded-md py-1.5 font-semibold {tab === k ? 'bg-[#302e2b] text-white' : 'text-[#8b8987]'}" onclick={() => (tab = k as typeof tab)}>{l}</button>
      {/each}
    </div>

    {#if tab === 'chesscom'}
      <label class="mb-1 block text-xs font-semibold tracking-wide text-[#8b8987] uppercase" for="cc-user">Chess.com username</label>
      <input id="cc-user" class="input mb-3 w-full" bind:value={username} placeholder="your username" onkeydown={(e) => e.key === 'Enter' && sync()} />
      <div class="mb-1 text-xs font-semibold tracking-wide text-[#8b8987] uppercase">Range</div>
      <div class="mb-3 flex flex-wrap gap-1.5">
        {#each [['7d', 'Last 7d'], ['30d', 'Last 30d'], ['month', 'This month'], ['3m', '3 months'], ['custom', 'Custom']] as [k, l]}
          <button class="chip {range === k ? 'on' : ''}" onclick={() => (range = k as typeof range)}>{l}</button>
        {/each}
        {#if range === 'custom'}
          <input class="input w-20 py-1" type="number" min="1" max="24" bind:value={customMonths} aria-label="Months" /> <span class="self-center text-xs">months</span>
        {/if}
      </div>
      <div class="mb-1 text-xs font-semibold tracking-wide text-[#8b8987] uppercase">Time control</div>
      <div class="mb-3 flex flex-wrap gap-1.5">
        {#each ['bullet', 'blitz', 'rapid', 'daily'] as tc}
          <button class="chip capitalize {timeClasses.has(tc) ? 'on' : ''}" onclick={() => toggleTc(tc)}>{TC_ICON[tc]} {tc}</button>
        {/each}
      </div>
      <div class="mb-4 grid grid-cols-3 gap-2">
        <select class="input px-2 text-xs" bind:value={rated} aria-label="Rated">
          <option value="all">Any</option><option value="rated">Rated</option><option value="unrated">Casual</option>
        </select>
        <select class="input px-2 text-xs" bind:value={color} aria-label="Color">
          <option value="both">Both sides</option><option value="white">As White</option><option value="black">As Black</option>
        </select>
        <select class="input px-2 text-xs" bind:value={result} aria-label="Result">
          <option value="all">All results</option><option value="win">Wins</option><option value="loss">Losses</option><option value="draw">Draws</option>
        </select>
      </div>
      <button class="btn btn-primary w-full py-2.5" onclick={sync} disabled={busy || !username}>{busy ? 'Syncing…' : '⟳ Sync Games'}</button>
      <p class="mt-2 text-xs text-[#6f6d6a]">Uses the public Chess.com Published-Data API. Re-syncing only adds new games.</p>
    {:else if tab === 'pgn'}
      <textarea class="input mb-3 h-48 w-full font-mono text-xs" bind:value={pgnText} placeholder="Paste one or more PGN games…"></textarea>
      <div class="flex gap-2">
        <button class="btn btn-primary flex-1" onclick={() => importPgn(pgnText)} disabled={busy || !pgnText.trim()}>Import PGN</button>
        <label class="btn cursor-pointer">
          Upload .pgn
          <input type="file" accept=".pgn,text/plain" class="hidden" onchange={async (e) => {
            const f = (e.currentTarget as HTMLInputElement).files?.[0];
            if (f) importPgn(await f.text());
          }} />
        </label>
      </div>
    {:else}
      <input class="input mb-3 w-full" bind:value={gameUrl} placeholder="https://www.chess.com/game/live/123456789" />
      <button class="btn btn-primary w-full" onclick={importUrl} disabled={busy || !gameUrl}>Import & open</button>
    {/if}
    </div>
    {#if msg}
      <div class="mt-3 rounded-md px-3 py-2 text-sm {msg.ok ? 'bg-[#81b64c]/15 text-[#a6d36f]' : 'bg-[#ca3431]/15 text-[#ff8a7a]'}">{msg.text}</div>
    {/if}
  </section>

  <!-- Library -->
  <section class="card overflow-hidden">
    <div class="flex flex-wrap items-center gap-2 border-b border-[#2a2825] px-4 py-3 max-sm:px-3">
      <h2 class="text-lg font-bold text-white">Games <span class="tabular text-sm font-normal text-[#8b8987]">{total}</span></h2>
      <div class="flex flex-wrap gap-1.5 sm:ml-3">
        {#each [['', 'All'], ['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['daily', 'Daily']] as [k, l]}
          <button class="chip {tcFilter === k ? 'on' : ''}" onclick={() => ((tcFilter = k), load())}>{l}</button>
        {/each}
      </div>
      {#if unanalyzed.length}
        <button class="btn ml-auto" onclick={() => (selected = new Set(unanalyzed.map((g) => g.id)))}>Select {unanalyzed.length} unanalyzed</button>
      {/if}
    </div>
    {#if loading}
      <p class="p-6 text-[#8b8987]">Loading…</p>
    {:else if !games.length}
      <div class="p-10 text-center text-[#8b8987]">
        <div class="mb-2 text-4xl">♟</div>
        No games yet. Sync your Chess.com games or paste a PGN to get started.
      </div>
    {:else}
      <div class="lg:max-h-[calc(100vh-190px)] lg:overflow-y-auto">
        <!-- below md each row becomes a card: players + result, opening + accuracy, key moves + buttons -->
        <table class="tabular w-full text-sm max-md:block md:[&_td]:pr-2 md:[&_th]:pr-2">
          <thead class="max-md:hidden sticky top-0 z-10 bg-[#1e1d1a] text-left text-xs tracking-wide text-[#8b8987] uppercase">
            <tr>
              <th class="w-8 py-2 pl-4"><input type="checkbox" class="accent-[#81b64c]" aria-label="Select all" checked={selected.size === games.length && games.length > 0} onchange={(e) => (selected = (e.currentTarget as HTMLInputElement).checked ? new Set(games.map((g) => g.id)) : new Set())} /></th>
              <th class="py-2">Date</th>
              <th>Players</th>
              <th>Result</th>
              <th>Opening</th>
              <th class="text-center">Time</th>
              <th class="text-center">Accuracy</th>
              <th>Key moves</th>
              <th class="pr-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="max-md:block">
            {#each games as g (g.id)}
              {@const o = outcome(g)}
              {@const me = g.userColor}
              {@const isCurrent = p?.current?.gameId === g.id}
              <tr class="border-t border-[#2a2825] max-md:grid max-md:grid-cols-[2rem_minmax(0,1fr)_auto] max-md:items-center max-md:gap-y-1.5 max-md:px-3 max-md:py-3 hover:bg-white/[0.02] {selected.has(g.id) ? 'bg-[#81b64c]/[0.06]' : ''}">
                <td class="max-md:row-span-3 md:py-2 md:pl-4"><input type="checkbox" class="accent-[#81b64c] max-md:h-5 max-md:w-5" aria-label="Select game" checked={selected.has(g.id)} onchange={() => toggle(g.id)} /></td>
                <td class="whitespace-nowrap text-[#8b8987] max-md:hidden">{date(g.endTime)}</td>
                <td class="max-md:col-start-2 max-md:row-start-1 md:max-w-[220px]">
                  {#each [['white', g.white], ['black', g.black]] as [c, pl]}
                    <div class="flex items-center gap-1.5 truncate">
                      <span class="h-2.5 w-2.5 shrink-0 rounded-sm {c === 'white' ? 'bg-[#e8e6e3]' : 'bg-[#4b4847]'}"></span>
                      <span class="truncate {me === c ? 'font-bold text-white' : 'text-[#d6d4d1]'}">{(pl as GameRecord['white']).username}</span>
                      <span class="text-[#8b8987]">({(pl as GameRecord['white']).rating || '?'})</span>
                    </div>
                  {/each}
                </td>
                <td class="max-md:col-start-3 max-md:row-start-1 max-md:self-start max-md:text-right"><span class="rounded px-2 py-0.5 text-xs font-bold {o.cls}">{o.label}</span></td>
                <td class="truncate text-[#bababa] max-md:col-span-2 max-md:col-start-2 max-md:text-xs md:max-w-[150px]" title={g.openingName}><span class="text-[#8b8987] md:hidden">{date(g.endTime)} · {tcLabel(g)} ·&nbsp;</span>{g.openingName ?? '—'}</td>
                <td class="text-center whitespace-nowrap text-[#bababa] max-md:hidden"><span class="text-[#8b8987]">{TC_ICON[g.timeClass] ?? ''}</span> {tcLabel(g)}</td>
                <td class="whitespace-nowrap max-md:col-start-3 max-md:row-start-1 max-md:self-end max-md:text-right md:text-center">
                  {#if g.whiteAccuracy !== undefined}
                    {@const mine = me === 'black' ? g.blackAccuracy : g.whiteAccuracy}
                    {@const theirs = me === 'black' ? g.whiteAccuracy : g.blackAccuracy}
                    <span class="font-bold text-white">{mine?.toFixed(1)}</span> <span class="text-[#6f6d6a]">vs</span> <span class="text-[#8b8987]">{theirs?.toFixed(1)}</span>
                  {:else}<span class="text-[#6f6d6a]">—</span>{/if}
                </td>
                <td class="max-md:col-start-2 max-md:row-start-3">
                  {#if g.badgeCounts}
                    <div class="flex items-center gap-2">
                      {#each [['brilliant', g.badgeCounts.brilliant], ['great', g.badgeCounts.great], ['miss', g.badgeCounts.miss], ['blunder', g.badgeCounts.blunder]] as [c, n]}
                        {#if n}<span class="flex items-center gap-0.5 text-xs font-bold"><ClassIcon c={c as any} size={15} />{n}</span>{/if}
                      {/each}
                    </div>
                  {/if}
                </td>
                <td class="text-right whitespace-nowrap max-md:col-start-3 max-md:row-start-3 md:pr-4">
                  {#if g.analysisStatus === 'done'}
                    <a class="btn px-2.5 py-1 text-xs" href="#/review/{g.id}">Review</a>
                    {#if (g.badgeCounts?.blunder ?? 0) + (g.badgeCounts?.mistake ?? 0) + (g.badgeCounts?.miss ?? 0) > 0}
                      <a class="btn px-2.5 py-1 text-xs" href="#/learn?game={g.id}">Practice</a>
                    {/if}
                  {:else if g.analysisStatus === 'queued' || g.analysisStatus === 'analyzing'}
                    <div class="ml-auto flex w-28 flex-col items-end gap-1 text-xs text-[#8b8987]">
                      {isCurrent ? 'Analyzing…' : 'Queued'}
                      <span class="h-1 w-full overflow-hidden rounded bg-[#302e2b]"
                        ><span class="block h-full bg-[#81b64c] transition-all" style="width:{isCurrent && p?.current ? (p.current.done / p.current.total) * 100 : 0}%"></span></span
                      >
                    </div>
                  {:else}
                    <a class="btn px-2.5 py-1 text-xs" href="#/review/{g.id}">View</a>
                    <button class="btn btn-primary px-2.5 py-1 text-xs" onclick={() => analyze([g.id])}>Analyze</button>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
</div>

{#if selected.size || running}
  <div class="fixed inset-x-2 bottom-[calc(1rem+var(--nav))] z-30 mx-auto flex w-fit items-center gap-4 max-sm:flex-wrap max-sm:justify-center max-sm:gap-2 rounded-xl border border-[#3a3835] bg-[#262421] px-4 py-3 shadow-2xl">
    {#if selected.size}
      <button class="btn btn-primary" onclick={() => analyze([...selected])}>
        Analyze {selected.size} selected game{selected.size === 1 ? '' : 's'} (depth {app.settings?.depth ?? 16})
      </button>
      <button class="text-sm text-[#8b8987] hover:text-white" onclick={() => (selected = new Set())}>Clear</button>
    {/if}
    {#if running && p}
      <div class="tabular flex items-center gap-3 text-sm text-[#d6d4d1] max-sm:flex-wrap max-sm:justify-center">
        <span class="h-2 w-40 overflow-hidden rounded bg-[#161512]"
          ><span class="block h-full bg-[#81b64c] transition-all" style="width:{((p.gamesDone + (p.current ? p.current.done / p.current.total : 0)) / p.gamesTotal) * 100}%"></span></span
        >
        {p.gamesDone} / {p.gamesTotal} games analyzed • {eta(p.etaSec)}
        {#if p.paused}
          <button class="btn px-2.5 py-1 text-xs" onclick={() => api.post('/analysis/resume')}>▶ Resume</button>
        {:else}
          <button class="btn px-2.5 py-1 text-xs" onclick={() => api.post('/analysis/pause')}>❚❚ Pause</button>
        {/if}
      </div>
    {/if}
  </div>
{/if}
