<script lang="ts">
  import { CLASS_META, CLASSIFICATIONS, type ClassCounts } from '@ca/core';
  import ClassIcon from './ClassIcon.svelte';
  let { white, black }: { white: ClassCounts; black: ClassCounts } = $props();
  let expanded = $state(true);
  const MAIN = ['brilliant', 'great', 'best', 'mistake', 'miss', 'blunder'];
  const rows = $derived(CLASSIFICATIONS.filter((c) => expanded || MAIN.includes(c)));
</script>

<div class="tabular text-[0.92rem]">
  {#each rows as c}
    {@const col = CLASS_META[c].color}
    <div class="grid grid-cols-[1fr_3rem_2rem_3rem] items-center rounded-md py-[3px] hover:bg-white/5">
      <span class="pl-1 font-bold" style="color:{col}">{CLASS_META[c].label}</span>
      {#each [white[c], black[c]] as n, j}
        <span class="mx-auto min-w-[2rem] rounded-full px-1.5 text-center font-extrabold {j ? 'order-last' : ''}" style={n ? `color:#fff;background:${col}` : 'color:#55524f'}>{n}</span>
      {/each}
      <span class="flex justify-center"><ClassIcon {c} size={20} /></span>
    </div>
  {/each}
  <button class="mt-1 w-full text-center text-xs font-semibold text-[#9e9c99] hover:text-white" onclick={() => (expanded = !expanded)}>
    {expanded ? 'Show less ▲' : 'Show all 11 classifications ▼'}
  </button>
</div>
