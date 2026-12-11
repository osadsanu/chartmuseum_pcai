import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createApi, fetchConfig, forgetChart, type Api, type ChartMap, type ServerConfig } from './api';
import {
  SERVER_ENDPOINT_ID,
  deleteSecrets,
  loadActiveId,
  loadEndpoints,
  saveActiveId,
  saveEndpoints,
  saveSecrets,
  type Endpoint,
  type Secrets,
} from './endpoints';

// ---------------------------------------------------------------- endpoints

interface EndpointsState {
  config: ServerConfig | null;
  configError: Error | null;
  endpoints: Endpoint[];
  active: Endpoint | null;
  api: Api | null;
  setActive: (id: string) => void;
  saveEndpoint: (endpoint: Endpoint, secrets: Secrets) => void;
  removeEndpoint: (id: string) => void;
}

const EndpointsContext = createContext<EndpointsState | null>(null);

export function EndpointsProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [configError, setConfigError] = useState<Error | null>(null);
  const [saved, setSaved] = useState<Endpoint[]>(loadEndpoints);
  const [activeId, setActiveId] = useState<string | null>(loadActiveId);
  const [secretsVersion, setSecretsVersion] = useState(0);

  useEffect(() => {
    fetchConfig().then(setConfig, setConfigError);
  }, []);

  const endpoints = useMemo(() => {
    const list: Endpoint[] = [];
    const def = config?.defaultEndpoint;
    if (def) {
      list.push({
        id: SERVER_ENDPOINT_ID,
        name: def.name,
        url: def.url,
        repo: def.repo,
        authType: 'none',
        username: '',
        insecure: false,
        remember: false,
        server: true,
      });
    }
    if (config?.allowCustomUrls !== false) list.push(...saved);
    return list;
  }, [config, saved]);

  const active = useMemo(
    () => endpoints.find((e) => e.id === activeId) ?? endpoints[0] ?? null,
    [endpoints, activeId],
  );

  const api = useMemo(
    () => (active ? createApi(active) : null),
    // secretsVersion: rebuild when credentials change
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, secretsVersion],
  );

  const setActive = useCallback((id: string) => {
    setActiveId(id);
    saveActiveId(id);
  }, []);

  const saveEndpoint = useCallback((endpoint: Endpoint, secrets: Secrets) => {
    setSaved((list) => {
      const exists = list.some((e) => e.id === endpoint.id);
      const next = exists ? list.map((e) => (e.id === endpoint.id ? endpoint : e)) : [...list, endpoint];
      saveEndpoints(next);
      return next;
    });
    saveSecrets(endpoint.id, secrets, endpoint.remember);
    forgetChart(endpoint.id);
    setSecretsVersion((v) => v + 1);
  }, []);

  const removeEndpoint = useCallback((id: string) => {
    setSaved((list) => {
      const next = list.filter((e) => e.id !== id);
      saveEndpoints(next);
      return next;
    });
    deleteSecrets(id);
    forgetChart(id);
  }, []);

  const value = useMemo(
    () => ({ config, configError, endpoints, active, api, setActive, saveEndpoint, removeEndpoint }),
    [config, configError, endpoints, active, api, setActive, saveEndpoint, removeEndpoint],
  );
  return <EndpointsContext.Provider value={value}>{children}</EndpointsContext.Provider>;
}

export function useEndpoints(): EndpointsState {
  const value = useContext(EndpointsContext);
  if (!value) throw new Error('useEndpoints outside EndpointsProvider');
  return value;
}

// ---------------------------------------------------------------- repository (chart list)

interface RepoState {
  charts: ChartMap | null;
  error: Error | null;
  loading: boolean;
  refresh: () => Promise<void>;
  /** Forget cached packages of a chart (after an upload or a delete) and refresh the list. */
  changed: (name?: string) => Promise<void>;
}

const RepoContext = createContext<RepoState | null>(null);

export function RepoProvider({ children }: { children: ReactNode }) {
  const { api, active } = useEndpoints();
  const [charts, setCharts] = useState<ChartMap | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(false);
  const run = useRef(0);

  const refresh = useCallback(async () => {
    if (!api) return;
    const id = ++run.current;
    setLoading(true);
    try {
      const result = await api.charts();
      if (id === run.current) {
        setCharts(result);
        setError(null);
      }
    } catch (e) {
      if (id === run.current) setError(e as Error);
    } finally {
      if (id === run.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    setCharts(null);
    setError(null);
    void refresh();
  }, [refresh]);

  const changed = useCallback(
    async (name?: string) => {
      if (active) forgetChart(active.id, name);
      await refresh();
    },
    [active, refresh],
  );

  const value = useMemo(() => ({ charts, error, loading, refresh, changed }), [charts, error, loading, refresh, changed]);
  return <RepoContext.Provider value={value}>{children}</RepoContext.Provider>;
}

export function useRepo(): RepoState {
  const value = useContext(RepoContext);
  if (!value) throw new Error('useRepo outside RepoProvider');
  return value;
}

// ---------------------------------------------------------------- toasts

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

const ToastContext = createContext<((kind: Toast['kind'], message: string) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const push = useCallback((kind: Toast['kind'], message: string) => {
    const id = next.current++;
    setToasts((list) => [...list.slice(-2), { id, kind, message }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), kind === 'error' ? 9000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span>{t.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="Dismiss"
              onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast outside ToastProvider');
  return value;
}
