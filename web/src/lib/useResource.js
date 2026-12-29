import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Loads one endpoint. A refresh keeps the old data on screen until the new
 * data lands, so nothing jumps; `updatedAt` feeds the freshness stamp.
 */
export function useResource(load, deps = []) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true, updatedAt: null });
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await loadRef.current();
      setState({ data, error: null, loading: false, updatedAt: new Date() });
      return data;
    } catch (error) {
      setState((s) => ({ ...s, error, loading: false }));
      return undefined;
    }
  }, []);

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const set = useCallback((update) => setState((s) => ({ ...s, data: typeof update === "function" ? update(s.data) : update })), []);

  return { ...state, reload, set };
}
