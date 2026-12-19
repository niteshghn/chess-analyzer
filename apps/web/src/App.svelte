<script lang="ts">
  import { onMount } from 'svelte';
  import SettingsModal from './components/SettingsModal.svelte';
  import { app, loadSettings, PROVIDER_LABEL, refreshDue } from './lib/stores/app.svelte';
  import { live, onWs } from './lib/stores/ws.svelte';
  import ChatView from './views/ChatView.svelte';
  import GamesView from './views/GamesView.svelte';
  import InsightsView from './views/InsightsView.svelte';
  import MistakesView from './views/MistakesView.svelte';
  import ReviewView from './views/ReviewView.svelte';

  let startError = $state('');

  onMount(() => {
    loadSettings().catch((e) => (startError = e.message));
    refreshDue().catch(() => {});
    return onWs((m) => m.type === 'analysis:done' && refreshDue());
  });

  const tabs = [
    { path: '/games', label: 'Games' },
    { path: '/review', label: 'Review' },
    { path: '/insights', label: 'Insights' },
    { path: '/learn', label: 'Learn from Mistakes' },
    { path: '/chat', label: 'Coach Chat' },
  ].filter((t) => !__BROWSER_BACKEND__ || t.path !== '/chat'); // chat needs an AI on the server
  const section = $derived('/' + app.route.path.split('/')[1]);
  const p = $derived(live.progress);
</script>

<header class="sticky top-0 z-40 flex h-12 items-center gap-1 border-b border-[#2a2825] bg-[#161512]/95 px-4 backdrop-blur">
  <a href="#/games" class="mr-4 flex items-center gap-2 text-[1.05rem] font-extrabold tracking-tight text-white">
    <span class="flex h-7 w-7 items-center justify-center rounded-md bg-[#81b64c] text-lg">♞</span>
    Chess Analyzer
  </a>
  {#each tabs as t}
    <a
      href="#{t.path}"
      class="relative flex h-12 items-center px-3 text-sm font-semibold transition-colors {section === t.path ? 'text-white' : 'text-[#9e9c99] hover:text-white'}"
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
        <span class="h-1.5 w-20 overflow-hidden rounded bg-[#302e2b]"
          ><span class="block h-full bg-[#81b64c] transition-all" style="width:{(p.gamesDone / p.gamesTotal) * 100}%"></span></span
        >
        {p.gamesDone}/{p.gamesTotal} analyzed{p.paused ? ' (paused)' : ''}
      </a>
    {/if}
    <span class="tabular rounded-full border border-[#2a2825] bg-[#1e1d1a] px-3 py-1 text-xs font-semibold text-[#bababa]" title={app.stockfish ?? 'Stockfish not found'}>
      <span class="mr-1 inline-block h-2 w-2 rounded-full {app.stockfish ? 'bg-[#81b64c]' : 'bg-[#ca3431]'}"></span>
      SF19 • {app.settings ? PROVIDER_LABEL[app.settings.coachProvider] : '…'}
    </span>
    <button class="text-xl text-[#9e9c99] hover:text-white" aria-label="Settings" onclick={() => (app.showSettings = true)}>⚙</button>
  </div>
</header>

<main class="mx-auto max-w-[1400px] px-4 py-4">
  {#if startError}
    <p class="mx-auto mt-16 max-w-md text-center text-lg text-white" role="alert">{startError}</p>
  {:else if section === '/review'}
    {#key app.route.path}<ReviewView id={app.route.path.split('/')[2]} />{/key}
  {:else if section === '/insights'}
    <InsightsView />
  {:else if section === '/chat' && !__BROWSER_BACKEND__}
    {#key app.route.query.game}<ChatView />{/key}
  {:else if section === '/learn'}
    {#key app.route.query.game}<MistakesView />{/key}
  {:else}
    <GamesView />
  {/if}
</main>

{#if app.showSettings && app.settings}<SettingsModal />{/if}
