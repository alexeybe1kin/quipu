import type { Chat } from "./types";

/**
 * On-device cache, backed by the Rust core (src-tauri/src/cache.rs, SQLite + FTS5).
 * In a plain browser (web build) there is no Rust core: every call is a no-op and search
 * returns nothing, so callers never need to check where they run.
 */
export interface SearchHit { chat_id: string; message_id: string; snippet: string }

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!inTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Chats from the last session, shown at once while the server answers. */
export const loadCachedChats = async (): Promise<Chat[]> => (await invoke<Chat[]>("cache_load")) ?? [];

/** Save the latest chat list; also rebuilds the offline search index. */
export const saveChats = async (chats: Chat[]): Promise<void> => { await invoke("cache_save", { chats }); };

/** Offline full-text search over cached messages (prefix match, best first). */
export const searchMessages = async (query: string, limit = 30): Promise<SearchHit[]> =>
  (await invoke<SearchHit[]>("cache_search", { query, limit })) ?? [];
