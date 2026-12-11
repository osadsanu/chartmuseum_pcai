import { useEffect, useRef, useState } from 'react';
import { href, type Route } from '../lib/router';
import { useEndpoints, useRepo } from '../lib/state';
import { Icon } from './Icon';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState<string>(() => {
    const saved = localStorage.getItem('cmweb.theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('cmweb.theme', next);
    setTheme(next);
  };
  return [theme, toggle];
}

export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
      <path d="M12 2v20" className="brand-spine" />
      <circle cx="12" cy="5.5" r="3.2" className="brand-node-a" />
      <circle cx="12" cy="13" r="2.4" className="brand-node-b" />
      <circle cx="12" cy="19.2" r="1.5" className="brand-node-c" />
    </svg>
  );
}

export function TopBar({ route }: { route: Route }) {
  const { endpoints, active, setActive, config } = useEndpoints();
  const { error, loading, charts } = useRepo();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const [theme, toggleTheme] = useTheme();

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (menu.current && !menu.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const status = error ? 'down' : loading && !charts ? 'pending' : charts ? 'up' : 'pending';
  const statusText = { up: 'Connected', down: 'Not connected', pending: 'Connecting' }[status];
  const section =
    route.page === 'chart' || route.page === 'compare' ? 'charts' : route.page;

  const nav: { page: Route['page']; label: string; hidden?: boolean }[] = [
    { page: 'charts', label: 'Charts' },
    { page: 'upload', label: 'Upload', hidden: config?.readOnly },
    { page: 'repository', label: 'Repository' },
  ];

  return (
    <header className="topbar">
      <a className="brand" href={href({ page: 'charts' })}>
        <BrandMark />
        <span className="brand-name">ChartMuseum</span>
      </a>
      {active && (
        <nav className="mainnav" aria-label="Main">
          {nav
            .filter((n) => !n.hidden)
            .map((n) => (
              <a
                key={n.page}
                href={href({ page: n.page } as Route)}
                className={section === n.page ? 'is-active' : ''}
                aria-current={section === n.page ? 'page' : undefined}
              >
                {n.label}
              </a>
            ))}
        </nav>
      )}
      <div className="topbar-end">
        {config?.readOnly && <span className="tag">Read-only</span>}
        {active && (
          <div className="switcher" ref={menu}>
            <button
              type="button"
              className="switcher-button"
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              title={`${statusText}: ${active.url}`}
            >
              <span className={`dot dot-${status}`} aria-hidden="true" />
              <span className="switcher-text">
                <span className="switcher-name">{active.name}</span>
                <span className="switcher-host">{hostOf(active.url)}</span>
              </span>
              <span className="visually-hidden">{statusText}. Change endpoint</span>
              <Icon name="chevronDown" />
            </button>
            {open && (
              <div className="menu" role="menu">
                {endpoints.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={e.id === active.id}
                    className="menu-item"
                    onClick={() => {
                      setActive(e.id);
                      setOpen(false);
                    }}
                  >
                    <span className="menu-check">{e.id === active.id && <Icon name="check" />}</span>
                    <span>
                      <span className="menu-title">{e.name}</span>
                      <span className="menu-sub">
                        {hostOf(e.url)}
                        {e.repo ? `/${e.repo}` : ''}
                      </span>
                    </span>
                  </button>
                ))}
                <div className="menu-sep" />
                <a className="menu-item" role="menuitem" href={href({ page: 'endpoints' })} onClick={() => setOpen(false)}>
                  <span className="menu-check">
                    <Icon name="server" />
                  </span>
                  <span className="menu-title">Manage endpoints</span>
                </a>
              </div>
            )}
          </div>
        )}
        <button
          type="button"
          className="btn btn-icon btn-quiet"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'}
          title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </div>
    </header>
  );
}
