<script lang="ts">
  import { api } from '../lib/api';
  import BoardThemePicker from './BoardThemePicker.svelte';
  import { app, PROVIDER_LABEL, type Settings, saveSettings } from '../lib/stores/app.svelte';
  let draft = $state<Settings>({ ...app.settings! });
  let test = $state<{ ok: boolean; text?: string; error?: string; ms: number } | null>(null);
  let testing = $state(false);
  let saving = $state(false);
  const providers = Object.keys(PROVIDER_LABEL) as Settings['coachProvider'][];
  const needsKey = $derived(['anthropic', 'openai', 'gemini'].includes(draft.coachProvider));

  async function save() {
    saving = true;
    await saveSettings(draft);
    saving = false;
    app.showSettings = false;
  }
  async function runTest() {
    testing = true;
    test = null;
    await saveSettings(draft);
    test = await api.post('/coach/test', { provider: draft.coachProvider });
    testing = false;
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation" onclick={(e) => e.target === e.currentTarget && (app.showSettings = false)}>
  <div class="card max-h-full w-full max-w-lg overflow-y-auto p-5" role="dialog" aria-modal="true" aria-label="Settings">
    <div class="mb-4 flex items-center justify-between">
      <h2 class="text-lg font-bold text-white">Settings</h2>
      <button class="text-[#8b8987] hover:text-white" aria-label="Close" onclick={() => (app.showSettings = false)}>✕</button>
    </div>
    <div class="space-y-4 text-sm">
      <label class="block">
        <span class="mb-1 block text-[#8b8987]">Your Chess.com username (whose mistakes to train)</span>
        <input class="input w-full" bind:value={draft.username} placeholder="e.g. hikaru" />
      </label>
      <fieldset class="rounded-lg border border-[#2a2825] p-3">
        <legend class="px-1 text-xs font-semibold tracking-wide text-[#8b8987] uppercase">Engine · {app.stockfish ? (__BROWSER_BACKEND__ ? 'Stockfish 19 Lite in your browser ✓' : 'Native Stockfish ✓') : 'Stockfish not found'}</legend>
        <div class="grid grid-cols-2 gap-3">
          <label>Deep pass depth <input class="input mt-1 w-full" type="number" min="8" max="30" bind:value={draft.depth} /></label>
          <label>Fast sweep depth <input class="input mt-1 w-full" type="number" min="6" max="20" bind:value={draft.fastDepth} /></label>
          <label>Engine processes <input class="input mt-1 w-full" type="number" min="1" max="16" bind:value={draft.engines} /></label>
          {#if !__BROWSER_BACKEND__}<label>Threads each <input class="input mt-1 w-full" type="number" min="1" max="16" bind:value={draft.threadsPerEngine} /></label>{/if}
        </div>
      </fieldset>
      {#if !__BROWSER_BACKEND__}
      <fieldset class="rounded-lg border border-[#2a2825] p-3">
        <legend class="px-1 text-xs font-semibold tracking-wide text-[#8b8987] uppercase">AI coach</legend>
        <div class="mb-3 flex flex-wrap gap-1.5">
          {#each providers as p}
            <button class="chip {draft.coachProvider === p ? 'on' : ''}" onclick={() => (draft.coachProvider = p)}>{PROVIDER_LABEL[p]}</button>
          {/each}
        </div>
        {#if draft.coachProvider !== 'rule'}
          <div class="grid gap-3">
            <label>Model (optional) <input class="input mt-1 w-full" bind:value={draft.coachModel} placeholder={draft.coachProvider === 'anthropic' ? 'claude-opus-5-5' : 'provider default'} /></label>
            {#if needsKey}
              <label>API key (stored only in your local SQLite) <input class="input mt-1 w-full" type="password" bind:value={draft.apiKey} placeholder="optional if set in env" /></label>
            {/if}
            {#if draft.coachProvider === 'ollama'}
              <label>Ollama URL <input class="input mt-1 w-full" bind:value={draft.ollamaUrl} /></label>
            {/if}
          </div>
        {:else}
          <p class="text-[#8b8987]">Instant, free explanations built from Stockfish lines + the tactical motif detector.</p>
        {/if}
        <div class="mt-3 flex items-center gap-3">
          <button class="btn" onclick={runTest} disabled={testing}>{testing ? 'Testing…' : `Test ${PROVIDER_LABEL[draft.coachProvider]} connection`}</button>
          {#if test}
            <span class="text-xs {test.ok ? 'text-[#a6d36f]' : 'text-[#ff6b57]'}">{test.ok ? `✓ ${test.text} (${(test.ms / 1000).toFixed(1)}s)` : `✕ ${test.error}`}</span>
          {/if}
        </div>
      </fieldset>
      {/if}
      <BoardThemePicker />
      <label class="flex items-center gap-2"><input type="checkbox" bind:checked={draft.sound} class="accent-[#81b64c]" /> Move sounds</label>
    </div>
    <div class="mt-5 flex justify-end gap-2">
      <button class="btn" onclick={() => (app.showSettings = false)}>Cancel</button>
      <button class="btn btn-primary" onclick={save} disabled={saving}>Save</button>
    </div>
  </div>
</div>
