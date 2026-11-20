import type { CSSProperties } from "react";

/**
 * Gridfinity-style dashboard units. A card is `w` units wide and `h` units tall,
 * where a unit is a square. Like gridfinity's finer height unit, heights come
 * in half-unit steps (rows on the grid are half a unit, see .dash-grid in
 * app/globals.css); widths are whole units.
 *
 * The board is 6 units wide on large screens, 4 on medium, 2 on phones.
 * Wider cards shrink to fit the board. `phone` optionally gives a different
 * size for the 2-wide phone board, for cards that need to reflow.
 */
export const BOARD_COLUMNS = [2, 4, 6] as const;

export type Width = 1 | 2 | 3 | 4 | 5 | 6;
export type Height = 0.5 | 1 | 1.5 | 2 | 2.5 | 3 | 3.5 | 4 | 4.5 | 5 | 5.5 | 6;
export type CardSize = { w: Width; h: Height; phone?: { w: 1 | 2; h: Height } };

/** CSS variables that place a card on the grid (consumed by .dash-cell). Heights are in half-unit rows. */
export function cellStyle({ w, h, phone }: CardSize): CSSProperties {
  return {
    "--w-2": phone?.w ?? Math.min(w, 2),
    "--h-2": (phone?.h ?? h) * 2,
    "--w-4": Math.min(w, 4),
    "--w-6": w,
    "--h": h * 2,
  } as CSSProperties;
}
