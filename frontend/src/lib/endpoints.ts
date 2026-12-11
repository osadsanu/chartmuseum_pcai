// Saved ChartMuseum endpoints live in this browser. Passwords and tokens are kept in
// sessionStorage (gone when the tab closes) unless the user ticks "Remember credentials".

export type AuthType = 'none' | 'basic' | 'bearer';

export interface Endpoint {
  id: string;
  name: string;
  url: string;
  repo: string;
  authType: AuthType;
  username: string;
  insecure: boolean;
  remember: boolean;
  /** Configured on the web server (CHARTMUSEUM_URL); its credentials stay on the server. */
  server?: boolean;
}

export interface Secrets {
  password?: string;
  token?: string;
}

export const SERVER_ENDPOINT_ID = 'server';
const LIST_KEY = 'cmweb.endpoints.v1';
const SECRETS_KEY = 'cmweb.secrets.v1';
const ACTIVE_KEY = 'cmweb.active.v1';

function readJson<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadEndpoints(): Endpoint[] {
  const list = readJson<Endpoint[]>(localStorage, LIST_KEY, []);
  return Array.isArray(list) ? list.filter((e) => e && e.id && e.url) : [];
}

export function saveEndpoints(list: Endpoint[]): void {
  localStorage.setItem(LIST_KEY, JSON.stringify(list.filter((e) => !e.server)));
}

export function loadSecrets(id: string): Secrets {
  const remembered = readJson<Record<string, Secrets>>(localStorage, SECRETS_KEY, {});
  const session = readJson<Record<string, Secrets>>(sessionStorage, SECRETS_KEY, {});
  return session[id] ?? remembered[id] ?? {};
}

export function saveSecrets(id: string, secrets: Secrets, remember: boolean): void {
  for (const storage of [localStorage, sessionStorage]) {
    const all = readJson<Record<string, Secrets>>(storage, SECRETS_KEY, {});
    delete all[id];
    const keep = (storage === localStorage) === remember;
    if (keep && (secrets.password || secrets.token)) all[id] = secrets;
    storage.setItem(SECRETS_KEY, JSON.stringify(all));
  }
}

export function deleteSecrets(id: string): void {
  saveSecrets(id, {}, false);
}

export function loadActiveId(): string | null {
  return localStorage.getItem(ACTIVE_KEY);
}

export function saveActiveId(id: string | null): void {
  if (id) localStorage.setItem(ACTIVE_KEY, id);
  else localStorage.removeItem(ACTIVE_KEY);
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function normalizeUrl(raw: string): string {
  let url = raw.trim();
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = 'http://' + url;
  return url.replace(/\/+$/, '');
}

export function validateUrl(raw: string): string | null {
  const url = normalizeUrl(raw);
  if (!url) return 'Enter the address of the ChartMuseum server.';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'The address must start with http:// or https://.';
    }
    if (!parsed.hostname) return 'The address has no host name.';
  } catch {
    return 'This is not a valid address.';
  }
  return null;
}

function base64Utf8(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Headers telling the web server which ChartMuseum to talk to, and how. */
export function endpointHeaders(endpoint: Endpoint, secrets?: Secrets): Record<string, string> {
  const headers: Record<string, string> = {};
  if (endpoint.server) return headers;
  headers['X-CM-URL'] = normalizeUrl(endpoint.url);
  if (endpoint.repo) headers['X-CM-Repo'] = endpoint.repo.replace(/^\/+|\/+$/g, '');
  if (endpoint.insecure) headers['X-CM-Insecure'] = 'true';
  const s = secrets ?? loadSecrets(endpoint.id);
  if (endpoint.authType === 'basic' && endpoint.username) {
    headers['X-CM-Auth'] = 'Basic ' + base64Utf8(`${endpoint.username}:${s.password ?? ''}`);
  } else if (endpoint.authType === 'bearer' && s.token) {
    headers['X-CM-Auth'] = 'Bearer ' + s.token;
  }
  return headers;
}

/** URL to give to `helm repo add`. */
export function repoUrl(endpoint: Pick<Endpoint, 'url' | 'repo'>): string {
  const base = normalizeUrl(endpoint.url);
  const repo = endpoint.repo.replace(/^\/+|\/+$/g, '');
  return repo ? `${base}/${repo}` : base;
}

/** A short name usable as a Helm repository alias. */
export function repoAlias(endpoint: Pick<Endpoint, 'name'>): string {
  const slug = endpoint.name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'chartmuseum';
}

/** True for Kubernetes service addresses, which only resolve inside the cluster. */
export function isClusterAddress(url: string): boolean {
  try {
    return /\.svc(\.cluster\.local)?$|\.cluster\.local$/.test(new URL(normalizeUrl(url)).hostname);
  } catch {
    return false;
  }
}
