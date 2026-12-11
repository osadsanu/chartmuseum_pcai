import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  reload: () => void;
}

function sameDeps(a: unknown[] | undefined, b: unknown[]): boolean {
  return !!a && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
}

/** Run `load` whenever `deps` change; results from stale runs are ignored.
 *
 * Data loaded for other inputs is never returned, not even during the render in which the
 * inputs change, so callers cannot mix old results with new inputs. A reload keeps showing the
 * current data until the new data arrives. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data?: T; error?: Error; deps?: unknown[]; loading: boolean }>({ loading: true });
  const run = useRef(0);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = ++run.current;
    const current = deps;
    setState((s) => ({ data: s.data, deps: s.deps, loading: true }));
    load().then(
      (data) => id === run.current && setState({ data, deps: current, loading: false }),
      (error: Error) => id === run.current && setState({ error, deps: current, loading: false }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const fresh = sameDeps(state.deps, deps);
  return {
    data: fresh ? state.data : undefined,
    error: fresh ? state.error : undefined,
    loading: state.loading || !fresh,
    reload,
  };
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
