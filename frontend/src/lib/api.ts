import { endpointHeaders, type Endpoint, type Secrets } from './endpoints';

export interface ChartVersion {
  name: string;
  version: string;
  appVersion?: string;
  description?: string;
  apiVersion?: string;
  type?: string;
  icon?: string;
  home?: string;
  sources?: string[];
  keywords?: string[];
  maintainers?: { name?: string; email?: string; url?: string }[];
  dependencies?: { name: string; version?: string; repository?: string; condition?: string; alias?: string }[];
  kubeVersion?: string;
  deprecated?: boolean;
  annotations?: Record<string, string>;
  created?: string;
  digest?: string;
  urls?: string[];
  [key: string]: unknown;
}

export type ChartMap = Record<string, ChartVersion[]>;

export interface ServerConfig {
  version: string;
  readOnly: boolean;
  allowCustomUrls: boolean;
  maxUploadMb: number;
  defaultEndpoint: { name: string; url: string; repo: string; hasCredentials: boolean } | null;
}

export interface RepoInfo {
  url: string;
  repo: string;
  repoUrl: string;
  healthy: boolean | null;
  serverVersion: string | null;
  charts: number;
  versions: number;
  lastUpdated: string | null;
  authenticated: boolean;
}

export interface FileEntry {
  path: string;
  size: number;
  sha256?: string;
}

export interface PackageListing {
  name: string;
  version: string;
  filename: string;
  size: number;
  digest: string;
  files: FileEntry[];
}

export interface FileContent {
  path: string;
  size: number;
  sha256: string;
  binary: boolean;
  truncated: boolean;
  content: string | null;
}

export type FileStatus = 'added' | 'removed' | 'modified' | 'unchanged';

export interface CompareResult {
  name: string;
  from: ChartVersion;
  to: ChartVersion;
  files: { path: string; status: FileStatus; oldSize: number | null; newSize: number | null }[];
}

export interface InspectResult {
  filename: string;
  size: number;
  digest: string;
  metadata: ChartVersion;
  files: FileEntry[];
  values: FileContent | null;
  exists: boolean | null;
  existsError: string | null;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const CSRF = { 'X-Requested-With': 'chartmuseum-web' };

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers: { ...CSRF, ...(init.headers ?? {}) } });
  } catch {
    throw new ApiError('The web server did not answer. Check that it is running.', 0, 'network');
  }
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    let code = 'error';
    try {
      const body = await response.json();
      if (body && typeof body.error === 'string') message = body.error;
      else if (body && typeof body.detail === 'string') message = body.detail;
      else if (body && Array.isArray(body.detail)) message = body.detail.map((d: { msg?: string }) => d.msg).join('; ');
      if (body && typeof body.code === 'string') code = body.code;
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, response.status, code);
  }
  return response;
}

export async function fetchConfig(): Promise<ServerConfig> {
  return (await send('api/config')).json();
}

function filenameFrom(response: Response, fallback: string): string {
  const header = response.headers.get('Content-Disposition') ?? '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1] : fallback;
}

const enc = encodeURIComponent;

// Package listings and file contents never change for a given digest, so they are memoized
// per endpoint until something is uploaded or deleted.
const memo = new Map<string, Promise<unknown>>();

export function forgetChart(endpointId: string, name?: string): void {
  const prefix = name ? `${endpointId}|${name}|` : `${endpointId}|`;
  for (const key of memo.keys()) if (key.startsWith(prefix)) memo.delete(key);
}

export function createApi(endpoint: Endpoint, secrets?: Secrets) {
  const headers = () => endpointHeaders(endpoint, secrets);
  const get = async <T,>(path: string): Promise<T> => (await send(path, { headers: headers() })).json();
  const cached = <T,>(key: string, load: () => Promise<T>): Promise<T> => {
    const full = `${endpoint.id}|${key}`;
    let promise = memo.get(full) as Promise<T> | undefined;
    if (!promise) {
      promise = load();
      memo.set(full, promise);
      promise.catch(() => memo.delete(full));
    }
    return promise;
  };
  const chartPath = (name: string, version: string) => `api/cm/charts/${enc(name)}/${enc(version)}`;

  return {
    info: () => get<RepoInfo>('api/cm/info'),
    charts: async () => (await get<{ charts: ChartMap }>('api/cm/charts')).charts,
    chart: async (name: string) => (await get<{ versions: ChartVersion[] }>(`api/cm/charts/${enc(name)}`)).versions,
    files: (name: string, version: string) =>
      cached(`${name}|${version}|files`, () => get<PackageListing>(`${chartPath(name, version)}/files`)),
    file: (name: string, version: string, path: string) =>
      cached(`${name}|${version}|file|${path}`, () =>
        get<FileContent>(`${chartPath(name, version)}/file?path=${enc(path)}`),
      ),
    compare: (name: string, from: string, to: string) =>
      cached(`${name}|compare|${from}|${to}`, () =>
        get<CompareResult>(`api/cm/compare/${enc(name)}?from=${enc(from)}&to=${enc(to)}`),
      ),
    index: () => get<{ url: string; content: string }>('api/cm/index'),
    async download(name: string, version: string, what: 'download' | 'prov' = 'download') {
      const response = await send(`${chartPath(name, version)}/${what}`, { headers: headers() });
      const fallback = `${name}-${version}.tgz${what === 'prov' ? '.prov' : ''}`;
      return { blob: await response.blob(), filename: filenameFrom(response, fallback) };
    },
    async inspect(file: Blob, filename: string): Promise<InspectResult> {
      const form = new FormData();
      form.append('chart', file, filename);
      return (await send('api/cm/inspect', { method: 'POST', body: form, headers: headers() })).json();
    },
    async upload(file: Blob, filename: string, options: { prov?: Blob; force?: boolean } = {}) {
      const form = new FormData();
      form.append('chart', file, filename);
      if (options.prov) form.append('prov', options.prov, filename + '.prov');
      if (options.force) form.append('force', 'true');
      const response = await send('api/cm/charts', { method: 'POST', body: form, headers: headers() });
      return response.json() as Promise<{ saved: boolean; name: string; version: string }>;
    },
    async remove(name: string, version: string) {
      await send(chartPath(name, version), { method: 'DELETE', headers: headers() });
    },
  };
}

export type Api = ReturnType<typeof createApi>;

/** Package a chart folder on the server. Returns the .tgz. */
export async function packageFolder(files: { path: string; file: File }[]) {
  const form = new FormData();
  for (const { path, file } of files) {
    form.append('files', file, file.name);
    form.append('paths', path);
  }
  const response = await send('api/package', { method: 'POST', body: form });
  const filename = response.headers.get('X-Chart-Filename') ?? filenameFrom(response, 'chart.tgz');
  return {
    blob: await response.blob(),
    filename,
    builtWith: response.headers.get('X-Built-With') ?? 'python',
  };
}
