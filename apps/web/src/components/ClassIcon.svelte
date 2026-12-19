<script lang="ts">
  import { CLASS_META, type MoveClassification } from '@ca/core';
  let { c, size = 18 }: { c: MoveClassification; size?: number } = $props();
  const m = $derived(CLASS_META[c]);
</script>

<span
  class="inline-flex shrink-0 items-center justify-center rounded-full font-extrabold text-white leading-none"
  style="width:{size}px;height:{size}px;background:{m.color};font-size:{m.symbol.length > 1 && c !== 'book' && c !== 'excellent' ? size * 0.5 : size * 0.62}px"
  title={m.label}
  aria-label={m.label}>{m.symbol}</span
>
