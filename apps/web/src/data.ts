import { useEffect, useState } from "react";

const cache = new Map<string, Promise<unknown>>();

export function load<T>(path: string): Promise<T> {
  let hit = cache.get(path);
  if (!hit) {
    hit = fetch(`${import.meta.env.BASE_URL}data/${path}`).then((r) => {
      if (!r.ok) throw new Error(`無法載入 ${path}（${r.status}）`);
      return r.json();
    });
    hit.catch(() => cache.delete(path)); // 失敗後可以重試
    cache.set(path, hit);
  }
  return hit as Promise<T>;
}

/** path 為 null 時不載入。換路徑時先回傳 undefined，避免拿舊資料配新地區。 */
export function useData<T>(path: string | null, onError: (message: string) => void): T | undefined {
  const [state, setState] = useState<{ path: string; data: T }>();
  useEffect(() => {
    if (!path) return;
    let live = true;
    load<T>(path).then(
      (data) => live && setState({ path, data }),
      (e: Error) => live && onError(e.message),
    );
    return () => {
      live = false;
    };
  }, [path, onError]);
  return state && state.path === path ? state.data : undefined;
}
