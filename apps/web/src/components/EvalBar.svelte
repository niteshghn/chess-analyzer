<script lang="ts">
  import { evalText, whiteWin } from '../lib/chess';
  let { cp, mate, orientation = 'white' }: { cp?: number; mate?: number; orientation?: 'white' | 'black' } = $props();
  const pct = $derived(Math.min(97, Math.max(3, whiteWin(cp, mate))));
  const whiteAhead = $derived(mate !== undefined ? mate > 0 || (mate === 0 && (cp ?? 0) >= 0) : (cp ?? 0) >= 0);
  const flip = $derived(orientation === 'black');
</script>

<div class="relative h-full w-7 max-sm:w-5 overflow-hidden rounded-[3px] bg-[#403d39] select-none" aria-label="Evaluation {evalText(cp, mate)}">
  <div
    class="absolute inset-x-0 bg-[#f0f0f0] transition-[height] duration-500 ease-out {flip ? 'top-0' : 'bottom-0'}"
    style="height:{pct}%"
  ></div>
  <div class="absolute inset-x-0 top-1/2 h-px bg-[#e58f2a]/60"></div>
  <span
    class="tabular absolute inset-x-0 text-center text-[10px] max-sm:text-[8px] font-bold {whiteAhead !== flip ? 'bottom-1' : 'top-1'} {whiteAhead ? 'text-[#403d39]' : 'text-[#f0f0f0]'}"
    >{evalText(cp, mate).replace('+', '')}</span
  >
</div>
