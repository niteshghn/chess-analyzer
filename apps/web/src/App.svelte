<script lang="ts">
  import { onMount } from 'svelte';
  import SettingsModal from './components/SettingsModal.svelte';
  import { countView } from './lib/analytics';
  import { app, loadSettings, PROVIDER_LABEL, refreshDue } from './lib/stores/app.svelte';
  import { live, onWs } from './lib/stores/ws.svelte';
  import ChatView from './views/ChatView.svelte';
  import GamesView from './views/GamesView.svelte';
  import InsightsView from './views/InsightsView.svelte';
  import MistakesView from './views/MistakesView.svelte';
  import PuzzlesView from './views/PuzzlesView.svelte';
  import ReviewView from './views/ReviewView.svelte';

  let startError = $state('');

  onMount(() => {
    loadSettings().catch((e) => (startError = e.message));
    refreshDue().catch(() => {});
    return onWs((m) => m.type === 'analysis:done' && refreshDue());
  });

  const tabs = [
    { path: '/games', label: 'Games', short: 'Games', icon: '♟' },
    { path: '/review', label: 'Review', short: 'Review', icon: '🔍' },
    { path: '/insights', label: 'Insights', short: 'Insights', icon: '📊' },
    { path: '/learn', label: 'Learn from Mistakes', short: 'Learn', icon: '🎯' },
    { path: '/puzzles', label: 'Puzzles', short: 'Puzzles', icon: '🧩' },
    { path: '/chat', label: 'Coach Chat', short: 'Chat', icon: '💬' },
  ].filter((t) => !__BROWSER_BACKEND__ || t.path !== '/chat'); // chat needs an AI on the server
  const section = $derived('/' + app.route.path.split('/')[1]);
  $effect(() => countView(section));
  const p = $derived(live.progress);
</script>

<header class="sticky top-0 z-40 flex h-12 items-center gap-1 border-b max-lg:justify-between border-[#2a2825] bg-[#161512]/95 px-4 backdrop-blur">
  <a href="#/games" class="mr-4 flex items-center gap-2 text-[1.05rem] font-extrabold tracking-tight whitespace-nowrap text-white">
    <span class="flex h-7 w-7 items-center justify-center rounded-md bg-[#81b64c] text-lg">♞</span>
    Chess Analyzer
  </a>
  {#each tabs as t}
    <a
      href="#{t.path}"
      class="relative hidden h-12 items-center px-3 text-sm lg:flex font-semibold transition-colors {section === t.path ? 'text-white' : 'text-[#9e9c99] hover:text-white'}"
    >
      {t.label}
      {#if t.path === '/learn' && app.due > 0}
        <span class="tabular ml-1.5 rounded-full bg-[#ca3431] px-1.5 text-[11px] leading-[18px] font-bold text-white">{app.due}</span>
      {/if}
      {#if section === t.path}<span class="absolute inset-x-3 bottom-0 h-0.5 rounded bg-[#81b64c]"></span>{/if}
    </a>
  {/each}
  <div class="ml-auto flex items-center gap-3">
    {#if p && p.gamesTotal > 0 && (p.running || p.paused) && p.gamesDone < p.gamesTotal}
      <a href="#/games" class="tabular flex items-center gap-2 text-xs text-[#bababa]">
        <span class="h-1.5 w-20 overflow-hidden max-sm:hidden rounded bg-[#302e2b]"
          ><span class="block h-full bg-[#81b64c] transition-all" style="width:{(p.gamesDone / p.gamesTotal) * 100}%"></span></span
        >
        {p.gamesDone}/{p.gamesTotal} analyzed{p.paused ? ' (paused)' : ''}
      </a>
    {/if}
    <span class="tabular rounded-full border border-[#2a2825] max-sm:hidden bg-[#1e1d1a] px-3 py-1 text-xs font-semibold text-[#bababa]" title={app.stockfish ?? 'Stockfish not found'}>
      <span class="mr-1 inline-block h-2 w-2 rounded-full {app.stockfish ? 'bg-[#81b64c]' : 'bg-[#ca3431]'}"></span>
      SF19 • {app.settings ? PROVIDER_LABEL[app.settings.coachProvider] : '…'}
    </span>
    <button class="-mr-2 p-2 text-xl text-[#9e9c99] hover:text-white" aria-label="Settings" onclick={() => (app.showSettings = true)}>⚙</button>
  </div>
</header>

<main class="mx-auto max-w-[1400px] px-4 pt-4 pb-[calc(1rem+var(--nav))] max-sm:px-2 max-sm:pt-2">
  {#if startError}
    <p class="mx-auto mt-16 max-w-md text-center text-lg text-white" role="alert">{startError}</p>
  {:else if section === '/review'}
    {#key app.route.path}<ReviewView id={app.route.path.split('/')[2]} />{/key}
  {:else if section === '/insights'}
    <InsightsView />
  {:else if section === '/chat' && !__BROWSER_BACKEND__}
    {#key app.route.query.game}<ChatView />{/key}
  {:else if section === '/puzzles'}
    {#if app.settings}<PuzzlesView />{/if}
  {:else if section === '/learn'}
    {#key app.route.query.game}<MistakesView />{/key}
  {:else}
    <GamesView />
  {/if}
</main>

<nav class="fixed inset-x-0 bottom-0 z-40 flex h-[var(--nav)] border-t border-[#2a2825] bg-[#1e1d1a] pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Main">
  {#each tabs as t}
    <a
      href="#{t.path}"
      aria-label={t.label}
      aria-current={section === t.path ? 'page' : undefined}
      class="relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold {section === t.path ? 'bg-white/5 text-white' : 'text-[#9e9c99]'}"
    >
      <span class="text-lg leading-none" aria-hidden="true">{t.icon}</span>
      {t.short}
      {#if t.path === '/learn' && app.due > 0}
        <span class="tabular absolute top-1 left-1/2 ml-2 rounded-full bg-[#ca3431] px-1.5 text-[10px] leading-4 font-bold text-white">{app.due}</span>
      {/if}
      {#if section === t.path}<span class="absolute inset-x-4 top-0 h-0.5 rounded bg-[#81b64c]"></span>{/if}
    </a>
  {/each}
</nav>

{#if app.showSettings && app.settings}<SettingsModal />{/if}
