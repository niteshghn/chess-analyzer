<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { app, PROVIDER_LABEL } from '../lib/stores/app.svelte';

  let o = $state<any>(null);
  let range = $state(0); // days; 0 = all
  let openingColor = $state<'white' | 'black'>('white');
  let report = $state<{ loading: boolean; text?: string; provider?: string; error?: string } | null>(null);
  let hoverTrend = $state<number | null>(null);
  let hoverHist = $state<number | null>(null);

  async function load() {
    o = await api.get(`/insights/overview${range ? `?since=${Date.now() - range * 86_400_000}` : ''}`);
  }
  onMount(load);

  async function genReport() {
    report = { loading: true };
    const r = await api.post('/coach/patterns', { since: range ? Date.now() - range * 86_400_000 : 0 });
    report = { loading: false, text: r.text, provider: r.provider, error: r.error };
  }

  // chart geometry helpers
  const TW = 640;
  const TH = 170;
  const PAD = { l: 34, r: 10, t: 10, b: 22 };
  const tx = (i: number, n: number) => PAD.l + (n <= 1 ? (TW - PAD.l - PAD.r) / 2 : (i / (n - 1)) * (TW - PAD.l - PAD.r));
  const ty = (v: number, lo: number, hi: number) => PAD.t + (1 - (v - lo) / Math.max(1, hi - lo)) * (TH - PAD.t - PAD.b);
  const RES_COLOR: Record<string, string> = { W: '#81b64c', D: '#8b8987', L: '#ca3431' };

  const trend = $derived(o?.trend ?? []);
  const accLo = $derived(Math.max(0, Math.floor((Math.min(...trend.map((t: any) => t.accuracy), 100) - 5) / 10) * 10));
  const estLo = $derived(Math.floor((Math.min(...trend.map((t: any) => t.est), 3000) - 100) / 100) * 100);
  const estHi = $derived(Math.ceil((Math.max(...trend.map((t: any) => t.est), 0) + 100) / 100) * 100);
  const path = (key: 'accuracy' | 'est', lo: number, hi: number) =>
    trend.map((t: any, i: number) => `${i ? 'L' : 'M'}${tx(i, trend.length).toFixed(1)},${ty(t[key], lo, hi).toFixed(1)}`).join(' ');
  const spark = $derived(
    trend.length > 1
      ? trend.map((t: any, i: number) => `${i ? 'L' : 'M'}${((i / (trend.length - 1)) * 100).toFixed(1)},${(28 - ((t.accuracy - accLo) / (100 - accLo)) * 26).toFixed(1)}`).join(' ')
      : '',
  );
  const motifMax = $derived(Math.max(1, ...(o?.motifs ?? []).map((m: any) => m.count)));
  const histMax = $derived(Math.max(1, ...(o?.blunderHistogram ?? []).map((b: any) => b.count)));
  const rows = $derived(o?.openings.find((x: any) => x.color === openingColor)?.rows ?? []);
  const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
</script>

<div class="mb-4 flex flex-wrap items-center gap-2">
  <h1 class="mr-2 text-xl font-bold text-white">Insights & Patterns</h1>
  {#each [[0, 'All time'], [30, 'Last 30d'], [90, 'Last 90d']] as [d, l]}
    <button class="chip {range === d ? 'on' : ''}" onclick={() => ((range = d as number), load())}>{l}</button>
  {/each}
  {#if app.settings?.username}<span class="ml-auto text-sm text-[#8b8987]">Player: <b class="text-white">{app.settings.username}</b></span>{/if}
</div>

{#if !o}
  <p class="text-[#8b8987]">Loading…</p>
{:else if !o.kpis.games}
  <div class="card p-10 text-center text-[#8b8987]">
    <div class="mb-2 text-4xl">📊</div>
    No analyzed games for <b>{app.settings?.username || 'you'}</b> yet. Set your username in Settings, sync your games and analyze them.
  </div>
{:else}
  <!-- KPI strip -->
  <div class="tabular mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
    <div class="card p-4"><div class="text-xs text-[#8b8987]">Games analyzed</div><div class="text-3xl font-extrabold text-white">{o.kpis.games}</div></div>
    <div class="card p-4">
      <div class="text-xs text-[#8b8987]">Avg accuracy</div>
      <div class="flex items-end justify-between gap-2">
        <span class="text-3xl font-extrabold text-white">{o.kpis.avgAccuracy}<span class="text-lg text-[#8b8987]">%</span></span>
        {#if spark}<svg viewBox="0 0 100 30" class="h-8 w-20" aria-hidden="true"><path d={spark} fill="none" stroke="#81b64c" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" /></svg>{/if}
      </div>
    </div>
    <div class="card p-4"><div class="text-xs text-[#8b8987]">Avg game rating</div><div class="text-3xl font-extrabold text-white">{Math.round(o.kpis.avgEstRating)}</div></div>
    <div class="card p-4"><div class="text-xs text-[#8b8987]">Blunders / game</div><div class="text-3xl font-extrabold text-white">{o.kpis.blundersPerGame}</div></div>
    <div class="card p-4">
      <div class="text-xs text-[#8b8987]">Mistake drills mastered</div>
      <div class="text-3xl font-extrabold text-white">{o.kpis.drillsMastered}<span class="text-lg text-[#8b8987]"> / {o.kpis.drillsTotal}</span></div>
      <a href="#/learn" class="text-xs text-[#81b64c] hover:underline">{o.kpis.drillsDue} due today →</a>
    </div>
  </div>

  <div class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
    <!-- Accuracy trend -->
    <section class="card p-4">
      <div class="mb-2 flex items-center justify-between">
        <h2 class="font-bold text-white">Accuracy over time</h2>
        <div class="flex gap-3 text-xs text-[#8b8987]">
          {#each Object.entries(RES_COLOR) as [k, c]}<span class="flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-full" style="background:{c}"></span>{k === 'W' ? 'Win' : k === 'D' ? 'Draw' : 'Loss'}</span>{/each}
        </div>
      </div>
      <div class="relative">
        <svg viewBox="0 0 {TW} {TH}" class="w-full max-sm:[&_text]:text-[15px]" role="img" aria-label="Accuracy per game">
          {#each [accLo, (accLo + 100) / 2, 100] as g}
            <line x1={PAD.l} x2={TW - PAD.r} y1={ty(g, accLo, 100)} y2={ty(g, accLo, 100)} stroke="#2a2825" />
            <text x={PAD.l - 6} y={ty(g, accLo, 100) + 4} text-anchor="end" font-size="10" fill="#8b8987">{Math.round(g)}</text>
          {/each}
          <path d={path('accuracy', accLo, 100)} fill="none" stroke="#bababa" stroke-width="2" stroke-linejoin="round" />
          {#each trend as t, i}
            <circle cx={tx(i, trend.length)} cy={ty(t.accuracy, accLo, 100)} r={hoverTrend === i ? 6 : 4.5} fill={RES_COLOR[t.result]} stroke="#1e1d1a" stroke-width="2" />
            <rect x={tx(i, trend.length) - 8} y={PAD.t} width="16" height={TH - PAD.t - PAD.b} fill="transparent" role="presentation" onmouseenter={() => (hoverTrend = i)} onmouseleave={() => (hoverTrend = null)} />
          {/each}
          {#if trend.length}
            <text x={PAD.l} y={TH - 4} font-size="10" fill="#8b8987">{fmtDate(trend[0].t)}</text>
            <text x={TW - PAD.r} y={TH - 4} font-size="10" fill="#8b8987" text-anchor="end">{fmtDate(trend[trend.length - 1].t)}</text>
          {/if}
        </svg>
        {#if hoverTrend !== null && trend[hoverTrend]}
          {@const t = trend[hoverTrend]}
          <a href="#/review/{t.id}" class="tabular absolute top-0 rounded bg-black/85 px-2 py-1 text-xs text-white" style="left:{Math.min(70, (tx(hoverTrend, trend.length) / TW) * 100)}%">
            {fmtDate(t.t)} vs {t.opp} · <b>{t.accuracy}%</b> · {t.result}
          </a>
        {/if}
      </div>
      <h3 class="mt-3 mb-1 text-sm font-semibold text-[#bababa]">Estimated game rating</h3>
      <svg viewBox="0 0 {TW} 110" class="w-full max-sm:[&_text]:text-[15px]" role="img" aria-label="Estimated rating per game">
        {#each [estLo, estHi] as g}
          <line x1={PAD.l} x2={TW - PAD.r} y1={10 + (1 - (g - estLo) / Math.max(1, estHi - estLo)) * 80} y2={10 + (1 - (g - estLo) / Math.max(1, estHi - estLo)) * 80} stroke="#2a2825" />
          <text x={PAD.l - 6} y={14 + (1 - (g - estLo) / Math.max(1, estHi - estLo)) * 80} text-anchor="end" font-size="10" fill="#8b8987">{g}</text>
        {/each}
        <path d={trend.map((t: any, i: number) => `${i ? 'L' : 'M'}${tx(i, trend.length).toFixed(1)},${(10 + (1 - (t.est - estLo) / Math.max(1, estHi - estLo)) * 80).toFixed(1)}`).join(' ')} fill="none" stroke="#5c8bb0" stroke-width="2" stroke-linejoin="round" />
      </svg>
    </section>

    <!-- Tactical blindspots -->
    <section class="card p-4">
      <h2 class="mb-1 font-bold text-white">Tactical blindspots</h2>
      <p class="mb-3 text-xs text-[#8b8987]">Motifs detected on your mistakes, misses and blunders</p>
      {#each o.motifs.slice(0, 9) as m}
        <div class="tabular mb-2 grid grid-cols-[minmax(0,150px)_1fr_2rem] items-center gap-2 text-sm">
          <span class="truncate text-[#d6d4d1]">{m.label}</span>
          <div class="h-3.5 rounded-r bg-[#161512]"><div class="h-full rounded-r-[4px] bg-[#e58f2a]" style="width:{(m.count / motifMax) * 100}%"></div></div>
          <span class="text-right font-bold text-white">{m.count}</span>
        </div>
      {:else}<p class="text-sm text-[#8b8987]">No tactical motifs yet.</p>{/each}
    </section>

    <!-- Opening leaks -->
    <section class="card p-4 lg:col-span-2">
      <div class="mb-3 flex items-center gap-2">
        <h2 class="font-bold text-white">Opening repertoire leaks</h2>
        <div class="ml-auto flex rounded-lg bg-[#161512] p-0.5 text-xs font-semibold">
          {#each ['white', 'black'] as c}
            <button class="rounded-md px-3 py-1 capitalize {openingColor === c ? 'bg-[#302e2b] text-white' : 'text-[#8b8987]'}" onclick={() => (openingColor = c as 'white')}>As {c}</button>
          {/each}
        </div>
      </div>
      <div class="overflow-x-auto">
      <table class="tabular w-full min-w-[620px] text-sm">
        <thead class="text-left text-xs tracking-wide text-[#8b8987] uppercase">
          <tr><th class="pb-2">Opening</th><th class="pb-2 text-center">Games</th><th class="w-48 pb-2">W / D / L</th><th class="pb-2 text-center">Avg acc.</th><th class="pb-2">Most frequent early mistake</th></tr>
        </thead>
        <tbody>
          {#each rows.slice(0, 8) as r}
            <tr class="border-t border-[#2a2825]">
              <td class="max-w-[280px] truncate py-2 text-[#e8e6e3]" title={r.name}><span class="mr-1.5 text-xs text-[#6f6d6a]">{r.eco ?? ''}</span>{r.name}</td>
              <td class="text-center">{r.games}</td>
              <td>
                <div class="flex h-3.5 gap-[2px]" title="{r.w}W {r.d}D {r.l}L">
                  {#each [['W', r.w], ['D', r.d], ['L', r.l]] as [k, n]}
                    {#if n}<div class="h-full first:rounded-l-[4px] last:rounded-r-[4px]" style="width:{pct(n as number, r.games)}%;background:{RES_COLOR[k as string]}"></div>{/if}
                  {/each}
                </div>
                <div class="mt-0.5 text-[11px] text-[#8b8987]">{r.w}W · {r.d}D · {r.l}L</div>
              </td>
              <td class="text-center font-semibold text-white">{r.avgAccuracy ?? '—'}</td>
              <td class="text-[#bababa]">
                {#if r.topMistake}
                  <a class="text-[#ff8a7a] hover:underline" href="#/review/{r.topMistake.gameId}?ply={r.topMistake.ply}">{r.topMistake.moveNo}{r.topMistake.ply % 2 ? '.' : '...'} {r.topMistake.san}</a>
                  {#if r.topMistake.n > 1}<span class="text-xs text-[#8b8987]"> ×{r.topMistake.n}</span>{/if}
                {:else}<span class="text-[#6f6d6a]">—</span>{/if}
              </td>
            </tr>
          {:else}
            <tr><td colspan="5" class="py-4 text-center text-[#8b8987]">No games as {openingColor}.</td></tr>
          {/each}
        </tbody>
      </table>
      </div>
    </section>

    <!-- Time management -->
    <section class="card p-4">
      <h2 class="mb-3 font-bold text-white">Time management & tilt</h2>
      <div class="tabular grid gap-3 text-center sm:grid-cols-3">
        <div class="rounded-lg bg-[#161512] p-3"><div class="text-2xl font-extrabold text-white">{pct(o.time.timeTrouble, o.time.blunders)}%</div><div class="text-xs text-[#8b8987]">of blunders in time trouble<br />(&lt;30s or &lt;15% of base)</div></div>
        <div class="rounded-lg bg-[#161512] p-3"><div class="text-2xl font-extrabold text-white">{pct(o.time.impulsive, o.time.blunders)}%</div><div class="text-xs text-[#8b8987]">impulsive blunders<br />(&lt;2.5s with time left)</div></div>
        <div class="rounded-lg bg-[#161512] p-3"><div class="text-2xl font-extrabold text-white">{o.time.avgSecOnBlunders ?? '—'}s</div><div class="text-xs text-[#8b8987]">avg think on blunders<br />vs {o.time.avgSecOnOthers ?? '—'}s on other moves</div></div>
      </div>
      <div class="mt-3 rounded-lg bg-[#161512] p-3 text-sm text-[#bababa]">
        {#if o.tilt.gamesAfterTwoLosses}
          After 2+ losses in a row your accuracy is <b class="text-white">{o.tilt.accuracyAfter}%</b> vs <b class="text-white">{o.tilt.accuracyOverall}%</b> overall
          {o.tilt.accuracyAfter < o.tilt.accuracyOverall - 2 ? ' — consider a break after two losses.' : ' — no sign of tilt.'}
        {:else}No losing streaks in this range — no tilt data yet.{/if}
      </div>
    </section>

    <!-- Phases + histogram -->
    <section class="card p-4">
      <h2 class="mb-3 font-bold text-white">Accuracy by phase</h2>
      {#each ['opening', 'middlegame', 'endgame'] as ph}
        <div class="tabular mb-2 grid grid-cols-[100px_1fr_3rem] items-center gap-2 text-sm">
          <span class="text-[#d6d4d1] capitalize">{ph}</span>
          <div class="h-3.5 rounded-r bg-[#161512]"><div class="h-full rounded-r-[4px] bg-[#81b64c]" style="width:{o.phases[ph] ?? 0}%"></div></div>
          <span class="text-right font-bold text-white">{o.phases[ph] ?? '—'}</span>
        </div>
      {/each}
      <h2 class="mt-4 mb-1 font-bold text-white">Blunders by move number</h2>
      {#if o.blunderWindow}<p class="mb-2 text-xs text-[#8b8987]"><b class="text-white">{o.blunderWindow.share}%</b> of your blunders happen between moves {o.blunderWindow.from}–{o.blunderWindow.to}</p>{/if}
      <div class="relative flex h-28 items-end gap-[2px] border-b border-[#2a2825]">
        {#each o.blunderHistogram as b, i}
          <div class="flex h-full flex-1 items-end" role="presentation" onmouseenter={() => (hoverHist = i)} onmouseleave={() => (hoverHist = null)}>
            <div class="w-full rounded-t-[4px] {hoverHist === i ? 'bg-[#ff6b57]' : 'bg-[#ca3431]'}" style="height:{(b.count / histMax) * 100}%;min-height:{b.count ? 3 : 0}px"></div>
          </div>
        {/each}
        {#if hoverHist !== null}
          {@const b = o.blunderHistogram[hoverHist]}
          <div class="tabular absolute -top-6 rounded bg-black/85 px-2 py-0.5 text-xs text-white" style="left:{(hoverHist / 12) * 100}%">moves {b.from}–{b.to === 999 ? '…' : b.to}: {b.count}</div>
        {/if}
      </div>
      <div class="tabular mt-1 flex justify-between text-[10px] text-[#8b8987]"><span>1</span><span>15</span><span>30</span><span>45</span><span>60+</span></div>
    </section>

    <!-- AI report -->
    <section class="card p-4 lg:col-span-2">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <h2 class="font-bold text-white">AI monthly coaching report</h2>
        <span class="text-xs text-[#8b8987]">via {PROVIDER_LABEL[app.settings?.coachProvider ?? 'rule']}</span>
        <button class="btn btn-primary ml-auto" onclick={genReport} disabled={report?.loading}>{report?.loading ? 'Writing…' : '✦ Generate training plan'}</button>
      </div>
      {#if report?.loading}
        <div class="flex items-center gap-2 text-sm text-[#8b8987]"><span class="h-3 w-3 animate-spin rounded-full border-2 border-[#8b8987] border-t-transparent"></span> Sending your pattern summary and 8 representative mistakes to the coach…</div>
      {:else if report?.text}
        <div class="rounded-lg bg-[#161512] p-4 text-sm leading-relaxed whitespace-pre-wrap text-[#e8e6e3]">{report.text}</div>
        {#if report.error}<p class="mt-1 text-xs text-[#ff8a7a]">LLM unavailable ({report.error.slice(0, 100)}), showing the rule-based plan.</p>{/if}
      {:else}
        <p class="text-sm text-[#8b8987]">One click turns the patterns above (openings, motifs, clock habits, top mistakes) into a concrete weekly plan, with links into the Mistake Trainer.</p>
      {/if}
    </section>
  </div>
{/if}
