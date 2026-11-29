import { nanoid } from "nanoid";

const STORAGE_KEY = "kanbi:viewer";

/** Stable per-browser id for "seen" stats; falls back to a per-load id if storage is blocked. */
export function getViewerKey() {
  try {
    const existing = localStorage.getItem(STORAGE_KEY);
    if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
    const fresh = nanoid(21);
    localStorage.setItem(STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return nanoid(21);
  }
}
