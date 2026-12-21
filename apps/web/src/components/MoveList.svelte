<script lang="ts">
  import type { MoveClassification } from '@ca/core';
  import ClassIcon from './ClassIcon.svelte';
  interface M {
    san: string;
    c?: MoveClassification;
  }
  // variation: a move shown in place of the current one
  let { moves, current, variation, onSelect }: { moves: M[]; current: number; variation?: string; onSelect: (ply: number) => void } = $props();
  const rows = $derived(Array.from({ length: Math.ceil(moves.length / 2) }, (_, k) => [moves[2 * k], moves[2 * k + 1]]));
  let box: HTMLDivElement;
  // scroll only the list: scrollIntoView would also scroll the page and make the layout jump on every move
  $effect(() => {
    const el = box?.querySelector<HTMLElement>(`[data-ply="${current}"]`);
    if (el) box.scrollTop = el.offsetTop - box.clientHeight / 2;
  });
  const SHOW = new Set(['brilliant', 'great', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder', 'best', 'book', 'excellent']);
</script>

<div bind:this={box} class="tabular relative max-h-[220px] overflow-y-auto rounded-lg bg-[#1a1917] text-sm">
  {#each rows as [w, b], k}
    <div class="grid grid-cols-[2.6rem_1fr_1fr] items-center {k % 2 ? 'bg-white/[0.02]' : ''}">
      <span class="pl-3 text-[#6f6d6a]">{k + 1}.</span>
      {#each [w, b] as m, j}
        {#if m}
          {@const ply = 2 * k + j + 1}
          <button
            data-ply={ply}
            class="flex items-center gap-1.5 rounded px-2 py-1 text-left font-semibold hover:bg-white/5 {current === ply && !variation ? 'bg-[#4b4847] text-white' : 'text-[#d6d4d1]'}"
            onclick={() => onSelect(ply)}
          >
            {#if m.c && SHOW.has(m.c)}<ClassIcon c={m.c} size={16} />{/if}
            {m.san}
          </button>
        {:else}
          <span></span>
        {/if}
      {/each}
    </div>
    {#if variation && Math.ceil(current / 2) === k + 1}
      <div class="ml-4 flex items-center gap-1.5 border-l border-[#6f6d6a] py-1 pl-6 font-semibold" data-testid="variation">
        <span class="text-[#6f6d6a]">{k + 1}{current % 2 ? '.' : '...'}</span>
        <span class="flex items-center gap-1.5 rounded bg-[#4b4847] px-2 py-0.5 text-white"><ClassIcon c="best" size={16} />{variation}</span>
      </div>
    {/if}
  {/each}
</div>
