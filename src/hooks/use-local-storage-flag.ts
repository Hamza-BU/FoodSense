"use client";

import { useCallback, useSyncExternalStore } from "react";

// A true/false flag remembered in localStorage on this device (e.g. "this
// banner was dismissed"). Reads as `serverValue` during server rendering and
// hydration. If storage is blocked (private mode), setting it still works
// until the page reloads.

const listeners = new Set<() => void>();
const memory = new Map<string, boolean>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function read(key: string): boolean {
  if (memory.get(key)) return true;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function useLocalStorageFlag(key: string, serverValue: boolean): [boolean, () => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => serverValue,
  );
  const set = useCallback(() => {
    memory.set(key, true);
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Storage blocked: the in-memory value covers this page view.
    }
    listeners.forEach((listener) => listener());
  }, [key]);
  return [value, set];
}
