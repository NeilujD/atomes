// The Library Grid and List draw only the books near the screen: a Library of
// 1000 books in the page made each search keystroke slow on a phone. The books
// go in chunks of a few rows; a chunk out of reach is an empty box of its
// height, so the page keeps its length and the scroll its place.
// The heights go with the scroll into the history entry (library-state.ts): on
// the way back, each box takes the height it had, so the scroll lands on the
// same book, even where a height was only a guess.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { KeptWindow } from '../lib/library/library-state';

// Where the heights go for the way back, and the ones saved for it.
export interface WindowKeep {
  kept: { current: KeptWindow | undefined };
  saved: KeptWindow | undefined;
}

export interface Chunk<Item> {
  index: number;
  items: Item[];
  // Drawn, or an empty box of `height` px.
  shown: boolean;
  height: number;
}

// `groups`: the books under each letter in List; one group in Grid. `rows`:
// the rows of a chunk. `guess`: the height of a row before one is drawn.
export function useBookWindow<Item>(name: string, groups: Item[][], { rows, guess, kept, saved }: { rows: number; guess: number } & WindowKeep) {
  const root = useRef<HTMLDivElement>(null);
  // Grid: the columns the CSS gives, so each chunk ends on a full row.
  const [columns, setColumns] = useState(saved?.columns ?? 1);
  const perChunk = rows * columns;
  let index = 0;
  const chunks = groups.map((items) => Array.from({ length: Math.ceil(items.length / perChunk) }, (_, at) => ({ index: index++, items: items.slice(at * perChunk, (at + 1) * perChunk) })));
  const key = `${name} ${columns} ${chunks.flat().map(({ items }) => items.length).join(',')}`;

  // Measured: the width, each chunk's height, and the height of a row. Other
  // chunks (a new search) start again from the row; the way back, from `saved`.
  const seen = useRef<{ key: string; width: number; heights: number[]; row: number } | undefined>(undefined);
  if (seen.current?.key !== key) {
    const back = !seen.current && saved?.key === key ? saved : undefined;
    seen.current = { key, width: back?.width ?? 0, heights: back ? [...back.heights] : [], row: seen.current?.row ?? guess };
  }
  const [shown, setShown] = useState<boolean[]>([true]);

  const measure = () => {
    const box = root.current;
    const at = seen.current;
    if (!box || !at) return;
    const { width } = box.getBoundingClientRect();
    // A turned phone or a resized window: the heights change, maybe the columns.
    if (width !== at.width) {
      if (at.width !== 0) at.heights = [];
      at.width = width;
    }
    const grid = box.querySelector('ul[data-chunk]');
    const drawn = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : columns;
    if (drawn !== columns) {
      setColumns(drawn);
      return;
    }
    // A chunk is drawn while it is less than one screen away.
    const next: boolean[] = [];
    for (const element of box.querySelectorAll<HTMLElement>('[data-chunk]')) {
      const chunk = Number(element.dataset.chunk);
      const { top, bottom, height } = element.getBoundingClientRect();
      at.heights[chunk] = height;
      if (element.tagName === 'UL') at.row = height / Math.ceil(element.childElementCount / columns);
      next[chunk] = bottom > -innerHeight && top < 2 * innerHeight;
    }
    kept.current = { key, width, columns, heights: at.heights };
    setShown((before) => (next.length === before.length && next.every((each, chunk) => each === before[chunk]) ? before : next));
  };

  // After each draw, and on each scroll of the page or of the desktop panel.
  useLayoutEffect(measure);
  const latest = useRef(measure);
  latest.current = measure;
  useEffect(() => {
    const update = () => latest.current();
    addEventListener('scroll', update, { capture: true, passive: true });
    addEventListener('resize', update);
    return () => {
      removeEventListener('scroll', update, { capture: true });
      removeEventListener('resize', update);
    };
  }, []);

  const { heights, row } = seen.current;
  return {
    root,
    groups: chunks.map((each) =>
      each.map(({ index: chunk, items }): Chunk<Item> => ({
        index: chunk,
        items,
        shown: shown[chunk] ?? false,
        height: heights[chunk] ?? Math.ceil(items.length / columns) * row,
      })),
    ),
  };
}

// Each chunk: its books in a list (`class`), or the empty box of its height.
export function Chunks<Item>({ chunks, class: name, item }: { chunks: Chunk<Item>[]; class?: string; item: (item: Item) => ComponentChildren }) {
  return (
    <>
      {chunks.map((chunk) =>
        chunk.shown ? (
          <ul key={chunk.index} class={name} data-chunk={chunk.index}>
            {chunk.items.map(item)}
          </ul>
        ) : (
          <div key={chunk.index} data-chunk={chunk.index} aria-hidden="true" style={{ height: `${chunk.height}px` }} />
        ),
      )}
    </>
  );
}
