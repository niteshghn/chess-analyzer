<script lang="ts">
  import { posFromFen } from '@ca/core';
  import { Chessground } from 'chessground';
  import type { Api } from 'chessground/api';
  import type { DrawShape } from 'chessground/draw';
  import type { Key } from 'chessground/types';
  import { chessgroundDests } from 'chessops/compat';
  import { onDestroy, onMount } from 'svelte';

  interface Props {
    fen: string;
    orientation?: 'white' | 'black';
    lastMove?: string[] | null;
    movableColor?: 'white' | 'black' | 'both' | null;
    shapes?: DrawShape[];
    onMove?: (orig: string, dest: string) => void;
    onWheel?: (dir: 1 | -1) => void;
    shake?: boolean;
  }
  let { fen, orientation = 'white', lastMove = null, movableColor = null, shapes = [], onMove, onWheel, shake = false }: Props = $props();

  let el: HTMLDivElement;
  let wrap: HTMLDivElement;
  let cg: Api | null = null;

  function config() {
    const pos = posFromFen(fen);
    const turn = pos.turn;
    const canMove = movableColor === 'both' || movableColor === turn;
    return {
      fen,
      orientation,
      turnColor: turn,
      check: pos.isCheck() ? turn : false,
      lastMove: (lastMove ?? undefined) as Key[] | undefined,
      movable: {
        free: false,
        color: canMove ? turn : undefined,
        dests: canMove ? (chessgroundDests(pos) as Map<Key, Key[]>) : new Map(),
        showDests: true,
      },
    } as const;
  }

  onMount(() => {
    cg = Chessground(el, {
      ...config(),
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      premovable: { enabled: false },
      draggable: { showGhost: true },
      drawable: { enabled: true, visible: true, autoShapes: shapes },
    });
    cg.set({ movable: { events: { after: (o, d) => onMove?.(o, d) } } });
    // non-passive so scrolling over the board scrubs moves instead of the page
    wrap.addEventListener('wheel', wheel, { passive: false });
  });
  onDestroy(() => cg?.destroy());

  $effect(() => {
    const c = config();
    cg?.set(c);
  });
  $effect(() => {
    cg?.setAutoShapes(shapes);
  });

  function wheel(e: WheelEvent) {
    if (!onWheel) return;
    e.preventDefault();
    onWheel(e.deltaY > 0 ? 1 : -1);
  }
</script>

<div bind:this={wrap} class="relative aspect-square w-full {shake ? 'shake' : ''}">
  <!-- inline style: chessground's unlayered .cg-wrap{position:relative} beats Tailwind's layered utilities -->
  <div bind:this={el} style="position:absolute;inset:0"></div>
</div>
