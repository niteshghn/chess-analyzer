<script lang="ts" module>
  // module-level so the conversation survives switching tabs
  type Msg = { role: 'user' | 'assistant'; content: string; error?: boolean };
  const chat = $state({ messages: [] as Msg[], gameId: '' });
</script>

<script lang="ts">
  import type { GameRecord } from '@ca/core';
  import { onDestroy, tick } from 'svelte';
  import { api } from '../lib/api';
  import { app, PROVIDER_LABEL, type Settings } from '../lib/stores/app.svelte';

  const AI = (Object.keys(PROVIDER_LABEL) as Settings['coachProvider'][]).filter((p) => p !== 'rule');
  let provider = $state<Settings['coachProvider']>(app.settings?.coachProvider && app.settings.coachProvider !== 'rule' ? app.settings.coachProvider : 'claude');
  let input = $state('');
  let busy = $state(false);
  let game = $state<GameRecord | null>(null);
  let ctrl: AbortController | null = null;
  let scroller: HTMLDivElement;

  // a new ?game= starts a fresh conversation about that game
  const qGame = app.route.query.game ?? '';
  if (qGame !== chat.gameId) chat.messages = [];
  chat.gameId = qGame;
  $effect(() => {
    if (chat.gameId) api.get(`/games/${chat.gameId}`).then((r) => (game = r.game)).catch(() => (game = null));
    else game = null;
  });
  onDestroy(() => ctrl?.abort());

  const suggestions = $derived(
    chat.gameId
      ? ['What was the turning point of this game?', 'What should I have played instead of my worst move?', 'What does this game say about my weaknesses?', 'How should I play this opening next time?']
      : ['What are my 3 biggest weaknesses?', 'Build me a 2-week training plan', 'Why do I lose games — tactics, time or openings?', 'Which openings should I change?'],
  );

  const scrollDown = async () => {
    await tick();
    scroller?.scrollTo({ top: scroller.scrollHeight });
  };

  async function send(text = input) {
    text = text.trim();
    if (!text || busy) return;
    input = '';
    chat.messages.push({ role: 'user', content: text });
    const history = chat.messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    chat.messages.push({ role: 'assistant', content: '' });
    const reply = chat.messages[chat.messages.length - 1];
    busy = true;
    scrollDown();
    ctrl = new AbortController();
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: history, gameId: chat.gameId || undefined, provider }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
      // Server-Sent Events over a POST body: read "event:/data:" blocks separated by blank lines
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const event = /^event: ?(.*)$/m.exec(block)?.[1];
          const data = JSON.parse(/^data: ?(.*)$/m.exec(block)?.[1] ?? '{}');
          if (event === 'delta') {
            reply.content += data.text;
            scrollDown();
          } else if (event === 'error') throw new Error(data.error);
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        reply.content = `Coach unavailable: ${(e as Error).message}`;
        reply.error = true;
      }
    } finally {
      busy = false;
      ctrl = null;
    }
  }

  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  // escape first, then allow only **bold**
  const render = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const opp = (g: GameRecord) => (g.userColor === 'black' ? g.white : g.black);
</script>

<div class="mx-auto flex h-[calc(100dvh-88px-var(--nav))] max-w-[900px] flex-col gap-3">
  <div class="flex flex-wrap items-center gap-2">
    <h1 class="title-grad mr-2 text-xl font-extrabold">Coach Chat</h1>
    {#if game}
      <span class="flex items-center gap-1.5 rounded-full bg-[#2563eb]/20 px-3 py-1 text-xs font-semibold text-[#9cc3ff]">
        About: vs {opp(game).username} · {new Date(game.endTime).toLocaleDateString()}
        <a class="ml-1 text-white/70 hover:text-white" href="#/chat" aria-label="Chat about all games">✕</a>
      </span>
    {:else}
      <span class="rounded-full bg-[#81b64c]/15 px-3 py-1 text-xs font-semibold text-[#a8e06c]">About: all your analyzed games</span>
    {/if}
    <div class="flex flex-wrap gap-1.5 sm:ml-auto">
      {#each AI as p}
        <button class="chip {provider === p ? 'on' : ''}" onclick={() => (provider = p)}>{PROVIDER_LABEL[p]}</button>
      {/each}
    </div>
  </div>

  <div bind:this={scroller} class="card review-panel flex-1 space-y-4 overflow-y-auto p-4">
    {#if !chat.messages.length}
      <div class="flex h-full flex-col items-center justify-center gap-4 text-center">
        <div class="text-5xl">♞</div>
        <p class="max-w-md text-[#d6d4d1]">
          Ask anything about your games. {PROVIDER_LABEL[provider]} reads your Stockfish-verified stats, recent games{chat.gameId ? ' and this game move by move' : ''}, and suggests how to improve.
        </p>
        <div class="flex max-w-xl flex-wrap justify-center gap-2">
          {#each suggestions as q}
            <button class="rounded-full border border-[#4f9cf0]/40 bg-[#2563eb]/15 px-3 py-1.5 text-sm font-semibold text-[#cfe3ff] hover:bg-[#2563eb]/30" onclick={() => send(q)}>{q}</button>
          {/each}
        </div>
      </div>
    {/if}
    {#each chat.messages as m}
      {#if m.role === 'user'}
        <div class="ml-auto max-w-[80%] rounded-2xl rounded-br-sm bg-gradient-to-br from-[#4f9cf0] to-[#2563eb] px-4 py-2.5 whitespace-pre-wrap text-white shadow">{m.content}</div>
      {:else}
        <div class="flex items-start gap-3">
          <div class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[#81b64c] bg-[#81b64c]/20 text-xl">♞</div>
          <div class="max-w-[85%] rounded-2xl rounded-tl-sm px-4 py-2.5 leading-relaxed whitespace-pre-wrap shadow {m.error ? 'bg-[#ca3431]/20 text-[#ffb4a8]' : 'bg-white text-[#24221f]'}">
            {#if m.content}{@html render(m.content)}{:else}<span class="flex items-center gap-2 text-[#6b6865]"><span class="h-3 w-3 animate-spin rounded-full border-2 border-[#6b6865] border-t-transparent"></span> Coach is reading your games…</span>{/if}
          </div>
        </div>
      {/if}
    {/each}
  </div>

  <form class="flex gap-2" onsubmit={(e) => (e.preventDefault(), send())}>
    <input class="input flex-1 py-3 text-base" bind:value={input} placeholder={chat.gameId ? 'Ask about this game…' : 'Ask about your games, openings, weaknesses…'} disabled={busy} />
    {#if busy}
      <button type="button" class="btn btn-hot px-5" onclick={() => ctrl?.abort()}>Stop</button>
    {:else}
      <button class="btn btn-primary px-6" disabled={!input.trim()}>Send</button>
    {/if}
    {#if chat.messages.length && !busy}
      <button type="button" class="btn" onclick={() => (chat.messages = [])}>New chat</button>
    {/if}
  </form>
</div>
