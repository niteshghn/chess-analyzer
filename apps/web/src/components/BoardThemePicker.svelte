<script lang="ts">
  import { BOARD_THEMES } from '../lib/boardThemes';
  import { app, setBoardTheme } from '../lib/stores/app.svelte';
</script>

<div class="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Board theme">
  <span class="mr-1 text-xs font-semibold text-[#9e9c99]">🎨 Board</span>
  {#each BOARD_THEMES as t}
    <button
      role="radio"
      aria-checked={app.boardTheme === t.id}
      title={t.name}
      aria-label={t.name}
      class="grid h-6 w-6 grid-cols-2 overflow-hidden rounded-md transition-transform hover:scale-110 {app.boardTheme === t.id ? 'ring-2 ring-white ring-offset-2 ring-offset-[#161512]' : 'ring-1 ring-white/10'}"
      onclick={() => setBoardTheme(t.id)}
    >
      <span style="background:{t.light[0]}"></span><span style="background:linear-gradient(135deg,{t.dark[0]},{t.dark[1]})"></span>
      <span style="background:linear-gradient(135deg,{t.dark[0]},{t.dark[1]})"></span><span style="background:{t.light[1]}"></span>
    </button>
  {/each}
</div>
