<script lang="ts">
  let { name, rating, clock, material, color, isUser = false }: { name: string; rating?: number; clock?: number; material: { pieces: string; diff: number }; color: 'white' | 'black'; isUser?: boolean } = $props();
  const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}${s < 20 ? `.${Math.floor((s * 10) % 10)}` : ''}`;
  };
</script>

<div class="flex h-11 items-center gap-2.5 px-1">
  <div class="flex h-9 w-9 items-center justify-center rounded-md text-lg font-bold {color === 'white' ? 'bg-[#e8e6e3] text-[#312e2b]' : 'bg-[#312e2b] text-[#e8e6e3] ring-1 ring-[#4b4847]'}">
    {name.slice(0, 1).toUpperCase()}
  </div>
  <div class="min-w-0">
    <div class="flex items-center gap-1.5 text-sm font-semibold text-[#e8e6e3]">
      <span class="truncate">{name}</span>
      {#if rating}<span class="tabular font-normal text-[#8b8987]">({rating})</span>{/if}
      {#if isUser}<span class="rounded bg-[#81b64c]/20 px-1.5 text-[10px] font-bold text-[#a6d36f]">YOU</span>{/if}
    </div>
    <div class="h-4 text-sm leading-4 tracking-[-0.12em] text-[#8b8987]">
      {material.pieces}{#if material.diff > 0}<span class="ml-1.5 tracking-normal text-xs">+{material.diff}</span>{/if}
    </div>
  </div>
  {#if clock !== undefined}
    <div class="tabular ml-auto rounded-md px-2.5 py-1 text-lg font-semibold {color === 'white' ? 'bg-[#e8e6e3] text-[#312e2b]' : 'bg-[#262421] text-[#e8e6e3]'}">
      {fmt(clock)}
    </div>
  {/if}
</div>
