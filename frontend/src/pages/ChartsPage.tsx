import { useEffect, useMemo, useRef, useState } from 'react';
import { ChartIcon } from '../components/ChartIcon';
import { Icon } from '../components/Icon';
import { Empty, ErrorPanel, Spinner } from '../components/ui';
import type { ChartVersion } from '../lib/api';
import { formatDateTime, plural, relativeTime } from '../lib/format';
import { href } from '../lib/router';
import { useEndpoints, useRepo } from '../lib/state';

type Sort = 'name' | 'updated' | 'versions';

interface Row {
  name: string;
  latest: ChartVersion;
  count: number;
  updated: string;
}

export function ChartsPage() {
  const { charts, error, loading, refresh } = useRepo();
  const { config } = useEndpoints();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>(() => (localStorage.getItem('cmweb.sort') as Sort) || 'name');
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const rows = useMemo<Row[]>(() => {
    if (!charts) return [];
    return Object.entries(charts)
      .filter(([, versions]) => versions.length > 0)
      .map(([name, versions]) => ({
        name,
        latest: versions[0],
        count: versions.length,
        updated: versions.reduce((max, v) => (v.created && v.created > max ? v.created : max), ''),
      }));
  }, [charts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            String(r.latest.description ?? '').toLowerCase().includes(q) ||
            (r.latest.keywords ?? []).some((k) => String(k).toLowerCase().includes(q)),
        )
      : rows.slice();
    if (sort === 'updated') list.sort((a, b) => b.updated.localeCompare(a.updated));
    else if (sort === 'versions') list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    else list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [rows, query, sort]);

  const totalVersions = rows.reduce((n, r) => n + r.count, 0);
  const newest = rows.reduce<Row | null>((best, r) => (!best || r.updated > best.updated ? r : best), null);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Charts</h1>
          {charts && (
            <p className="lede">
              {plural(rows.length, 'chart')} with {plural(totalVersions, 'version')}.
              {newest?.updated && (
                <>
                  {' '}
                  Last upload: <a href={href({ page: 'chart', name: newest.name })}>{newest.name} {newest.latest.version}</a>,{' '}
                  <time dateTime={newest.updated} title={formatDateTime(newest.updated)}>
                    {relativeTime(newest.updated)}
                  </time>
                  .
                </>
              )}
            </p>
          )}
        </div>
        <div className="toolbar">
          <label className="search">
            <Icon name="search" />
            <input
              ref={search}
              type="search"
              placeholder="Find a chart"
              aria-label="Find a chart by name, description or keyword"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <kbd aria-hidden="true">/</kbd>
          </label>
          <select
            aria-label="Sort charts"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as Sort);
              localStorage.setItem('cmweb.sort', e.target.value);
            }}
          >
            <option value="name">Name</option>
            <option value="updated">Recently updated</option>
            <option value="versions">Most versions</option>
          </select>
          <button type="button" className="btn btn-icon" onClick={() => void refresh()} aria-label="Reload the chart list" title="Reload">
            {loading ? <Spinner /> : <Icon name="refresh" />}
          </button>
        </div>
      </div>

      {error && <ErrorPanel title="Could not load the charts" error={error} onRetry={() => void refresh()} />}

      {!charts && !error && (
        <div className="table-skeleton" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="skeleton-row" />
          ))}
        </div>
      )}

      {charts && rows.length === 0 && (
        <Empty
          title="This repository has no charts yet"
          action={
            !config?.readOnly && (
              <a className="btn btn-primary" href={href({ page: 'upload' })}>
                <Icon name="upload" /> Upload a chart
              </a>
            )
          }
        >
          Upload a packaged chart or a chart folder, or push one with Helm.
        </Empty>
      )}

      {charts && rows.length > 0 && (
        <table className="charts-table">
          <thead>
            <tr>
              <th scope="col">Chart</th>
              <th scope="col">Latest</th>
              <th scope="col" className="hide-sm">App version</th>
              <th scope="col" className="num">Versions</th>
              <th scope="col" className="hide-sm">Updated</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const link = href({ page: 'chart', name: r.name });
              return (
                <tr key={r.name}>
                  <td>
                    <a className="chart-cell" href={link}>
                      <ChartIcon name={r.name} icon={r.latest.icon} />
                      <span className="chart-cell-text">
                        <span className="chart-name">
                          {r.name}
                          {r.latest.deprecated && <span className="tag tag-warn">Deprecated</span>}
                        </span>
                        {r.latest.description && <span className="chart-desc">{r.latest.description}</span>}
                      </span>
                    </a>
                  </td>
                  <td className="ver">{r.latest.version}</td>
                  <td className="hide-sm muted">{r.latest.appVersion ?? ''}</td>
                  <td className="num">{r.count}</td>
                  <td className="hide-sm muted">
                    <time dateTime={r.updated} title={formatDateTime(r.updated)}>
                      {relativeTime(r.updated)}
                    </time>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {charts && rows.length > 0 && filtered.length === 0 && (
        <p className="muted pad">No chart matches “{query}”.</p>
      )}
    </div>
  );
}
