<script lang="ts">
  import { CLASS_META, type MoveClassification } from '@ca/core';
  interface Pt {
    win: number; // White win % after this ply (index 0 = start)
    san?: string;
    label?: string;
    c?: MoveClassification;
  }
  let { points, current = -1, onSelect, height = 80 }: { points: Pt[]; current?: number; onSelect?: (i: number) => void; height?: number } = $props();
  const W = 400;
  const n = $derived(Math.max(1, points.length - 1));
  const x = (i: number) => (i / n) * W;
  const y = (w: number) => height - (w / 100) * height;
  const area = $derived(
    `M0,${height} ` + points.map((p, i) => `L${x(i).toFixed(1)},${y(p.win).toFixed(1)}`).join(' ') + ` L${W},${height} Z`,
  );
  const marks = $derived(
    points
      .map((p, i) => ({ ...p, i }))
      .filter((p) => p.c && ['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(p.c)),
  );
  let hover = $state<number | null>(null);
  let svg: SVGSVGElement;
  const idxAt = (e: MouseEvent) => {
    const r = svg.getBoundingClientRect();
    return Math.round(((e.clientX - r.left) / r.width) * n);
  };
</script>

<div class="relative">
  <svg
    bind:this={svg}
    viewBox="0 0 {W} {height}"
    preserveAspectRatio="none"
    class="block w-full cursor-pointer rounded-md"
    style="height:{height}px"
    role="slider"
    aria-label="Evaluation graph"
    aria-valuenow={current}
    tabindex="0"
    onmousemove={(e) => (hover = idxAt(e))}
    onmouseleave={() => (hover = null)}
    onclick={(e) => onSelect?.(idxAt(e))}
    onkeydown={(e) => e.key === 'Enter' && hover !== null && onSelect?.(hover)}
  >
    <rect width={W} height={height} fill="#3a3734" />
    <path d={area} fill="#f2f2f2" />
    <line x1="0" x2={W} y1={height / 2} y2={height / 2} stroke="#8b8987" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" opacity="0.6" />
    {#if current >= 0}
      <line x1={x(current)} x2={x(current)} y1="0" y2={height} stroke="#81b64c" stroke-width="2" vector-effect="non-scaling-stroke" />
    {/if}
    {#if hover !== null}
      <line x1={x(hover)} x2={x(hover)} y1="0" y2={height} stroke="#bababa" stroke-width="1" vector-effect="non-scaling-stroke" />
    {/if}
  </svg>
  <!-- markers drawn in HTML so they stay round under the stretched viewBox -->
  {#each marks as m}
    <span
      class="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[#3a3734]"
      style="left:{(x(m.i) / W) * 100}%;top:{y(m.win)}px;background:{CLASS_META[m.c!].color}"
    ></span>
  {/each}
  {#if hover !== null && points[hover]}
    <div
      class="tabular pointer-events-none absolute -top-8 z-10 -translate-x-1/2 rounded bg-black/85 px-2 py-0.5 text-xs whitespace-nowrap text-white"
      style="left:{Math.min(90, Math.max(10, (x(hover) / W) * 100))}%"
    >
      {points[hover].label ?? ''}
    </div>
  {/if}
</div>
