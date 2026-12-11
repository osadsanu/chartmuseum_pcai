import { useEffect, useState } from 'react';

// Hash routes, so the UI works behind any path prefix without server-side rewrites.
export type Route =
  | { page: 'charts' }
  | { page: 'chart'; name: string; version?: string; tab?: string; file?: string }
  | { page: 'compare'; name: string; from?: string; to?: string; file?: string }
  | { page: 'upload' }
  | { page: 'repository' }
  | { page: 'endpoints'; edit?: string }
  | { page: 'notfound' };

const enc = encodeURIComponent;

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  const [pathPart, query = ''] = raw.split('?');
  const params = new URLSearchParams(query);
  const seg = pathPart
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  if (seg.length === 0) return { page: 'charts' };
  switch (seg[0]) {
    case 'charts':
      if (seg.length === 1) return { page: 'charts' };
      if (seg[2] === 'compare') {
        return { page: 'compare', name: seg[1], from: seg[3], to: seg[4], file: params.get('file') ?? undefined };
      }
      return { page: 'chart', name: seg[1], version: seg[2], tab: seg[3], file: params.get('file') ?? undefined };
    case 'upload':
      return { page: 'upload' };
    case 'repository':
      return { page: 'repository' };
    case 'endpoints':
      return { page: 'endpoints', edit: seg[1] };
    default:
      return { page: 'notfound' };
  }
}

export function href(route: Route): string {
  switch (route.page) {
    case 'charts':
      return '#/';
    case 'chart': {
      let path = `#/charts/${enc(route.name)}`;
      if (route.version) path += `/${enc(route.version)}`;
      if (route.version && route.tab) path += `/${enc(route.tab)}`;
      if (route.file) path += `?file=${enc(route.file)}`;
      return path;
    }
    case 'compare': {
      let path = `#/charts/${enc(route.name)}/compare`;
      if (route.from && route.to) path += `/${enc(route.from)}/${enc(route.to)}`;
      if (route.file) path += `?file=${enc(route.file)}`;
      return path;
    }
    case 'upload':
      return '#/upload';
    case 'repository':
      return '#/repository';
    case 'endpoints':
      return route.edit ? `#/endpoints/${enc(route.edit)}` : '#/endpoints';
    default:
      return '#/';
  }
}

export function navigate(route: Route, replace = false): void {
  const target = href(route);
  if (replace) history.replaceState(null, '', target);
  else location.hash = target;
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
