<script lang="ts">
  import type { Snippet } from 'svelte';
  let { children, tone = '#81b64c', loading = false }: { children: Snippet; tone?: string; loading?: boolean } = $props();
</script>

<div class="flex items-start gap-3 max-sm:gap-2.5">
  <div class="relative mt-1 flex h-11 w-11 shrink-0 max-sm:h-8 max-sm:w-8 max-sm:text-lg items-center justify-center rounded-full text-2xl" style="background:{tone}22;border:2px solid {tone}">
    <span aria-hidden="true">♞</span>
  </div>
  <div class="relative min-w-0 flex-1 rounded-xl bg-white px-3.5 py-2.5 text-[0.92rem] leading-snug text-[#312e2b] shadow">
    <span class="absolute top-4 -left-1.5 h-3 w-3 rotate-45 bg-white"></span>
    {#if loading}
      <div class="flex items-center gap-2 text-[#6b6865]"><span class="h-3 w-3 animate-spin rounded-full border-2 border-[#6b6865] border-t-transparent"></span> Coach is thinking…</div>
    {:else}
      {@render children()}
    {/if}
  </div>
</div>
