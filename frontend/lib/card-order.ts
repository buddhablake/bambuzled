"use client";

import { useCallback, useSyncExternalStore } from "react";

const STORAGE_KEY = "bambuzled.cardOrder.v1";
const CHANGE_EVENT = "bambuzled:card-order";

function subscribe(onChange: () => void) {
  // "storage" fires for other tabs; our own writes fire CHANGE_EVENT.
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const read = () => localStorage.getItem(STORAGE_KEY);

/**
 * Card order saved in this browser. Cards added since the order was saved go at
 * the end (in default order); cards that no longer exist are dropped.
 */
export function useCardOrder<Id extends string>(defaults: readonly Id[]) {
  const saved = useSyncExternalStore(subscribe, read, () => null);

  let order: Id[] = [...defaults];
  if (saved) {
    try {
      const ids = (JSON.parse(saved) as string[]).filter((id): id is Id =>
        defaults.includes(id as Id),
      );
      order = [...new Set(ids), ...defaults.filter((id) => !ids.includes(id))];
    } catch {
      // corrupt value: fall back to defaults
    }
  }

  const setOrder = useCallback((next: Id[] | null) => {
    if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  const isDefault = order.every((id, i) => id === defaults[i]);
  return { order, setOrder, reset: () => setOrder(null), isDefault };
}
