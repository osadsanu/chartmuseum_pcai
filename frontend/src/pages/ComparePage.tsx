import { useEffect, useMemo, useState } from 'react';
import { DiffView, countChanges } from '../components/DiffView';
import { Icon } from '../components/Icon';
import { ReleaseRail } from '../components/ReleaseRail';
import { Empty, ErrorPanel, Loading } from '../components/ui';
import type { ChartVersion, CompareResult, FileStatus } from '../lib/api';
import { formatBytes, formatDate, plural } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { href, navigate, type Route } from '../lib/router';
import { useEndpoints, useRepo } from '../lib/state';

type CompareRoute = Extract<Route, { page: 'compare' }>;

const STATUS_LABEL: Record<FileStatus, string> = {
  modified: 'Changed',
  added: 'Added',
  removed: 'Removed',
  unchanged: 'Same',
};

const IGNORED_FIELDS = new Set(['name', 'version', 'created', 'digest', 'urls', 'dependencies']);

function show(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (Array.isArray(value)) {
    return value
      .map((v) => (typeof v === 'object' && v ? (v as { name?: string }).name ?? JSON.stringify(v) : String(v)))
      .join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function metadataChanges(a: ChartVersion, b: ChartVersion) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !IGNORED_FIELDS.has(k));
  const order = ['appVersion', 'description', 'kubeVersion', 'type', 'apiVersion', 'deprecated'];
  keys.sort((x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99) || x.localeCompare(y));
  return keys
    .map((key) => ({ key, from: show(a[key]), to: show(b[key]) }))
    .filter((c) => c.from !== c.to);
}

function dependencyChanges(a: ChartVersion, b: ChartVersion) {
  const map = (v: ChartVersion) =>
    new Map((Array.isArray(v.dependencies) ? v.dependencies : []).map((d) => [d.alias || d.name, d.version ?? '']));
  const before = map(a);
  const after = map(b);
  const names = [...new Set([...before.keys(), ...after.keys()])].sort();
  return names
    .map((name) => ({ name, from: before.get(name), to: after.get(name) }))
    .filter((d) => d.from !== d.to);
}

export function ComparePage({ route }: { route: CompareRoute }) {
  const { charts, error, refresh } = useRepo();
  const { api } = useEndpoints();
  const versions = charts?.[route.name];
  const { from, to } = route;
  const [mode, setMode] = useState<'unified' | 'split'>(() => (localStorage.getItem('cmweb.diff') as 'split') || 'unified');
  const [fullFile, setFullFile] = useState(false);
  const [showUnchanged, setShowUnchanged] = useState(false);

  // Default to the two newest versions.
  useEffect(() => {
    if (versions && versions.length > 1 && (!from || !to)) {
      navigate({ page: 'compare', name: route.name, from: versions[1].version, to: versions[0].version }, true);
    }
  }, [versions, from, to, route.name]);

  const result = useAsync<CompareResult | null>(
    () => (api && from && to ? api.compare(route.name, from, to) : Promise.resolve(null)),
    [api, route.name, from, to],
  );

  const files = result.data?.files ?? [];
  const changedFiles = files.filter((f) => f.status !== 'unchanged');
  const listed = showUnchanged ? files : changedFiles;
  const selected =
    route.file && files.some((f) => f.path === route.file)
      ? route.file
      : (changedFiles.find((f) => f.path === 'values.yaml') ?? changedFiles[0] ?? files[0])?.path;

  const go = (next: Partial<CompareRoute>, replace = false) =>
    navigate({ page: 'compare', name: route.name, from, to, file: route.file, ...next }, replace);

  if (error && !charts) return <div className="page"><ErrorPanel error={error} onRetry={() => void refresh()} /></div>;
  if (!charts) return <div className="page"><Loading /></div>;
  if (!versions || versions.length === 0) {
    return (
      <div className="page">
        <Empty title={`There is no chart called “${route.name}”`} action={<a className="btn" href={href({ page: 'charts' })}>Show all charts</a>} />
      </div>
    );
  }
  if (versions.length < 2) {
    return (
      <div className="page">
        <Empty title={`${route.name} has only one version`} action={<a className="btn" href={href({ page: 'chart', name: route.name })}>Back to {route.name}</a>}>
          Upload another version to compare them.
        </Empty>
      </div>
    );
  }

  const fromMeta = versions.find((v) => v.version === from);
  const toMeta = versions.find((v) => v.version === to);
  const fromIdx = versions.findIndex((v) => v.version === from);
  const toIdx = versions.findIndex((v) => v.version === to);
  const apart = Math.abs(fromIdx - toIdx);
  const days =
    fromMeta?.created && toMeta?.created
      ? Math.round(Math.abs(new Date(toMeta.created).getTime() - new Date(fromMeta.created).getTime()) / 86400000)
      : null;

  const counts = {
    modified: files.filter((f) => f.status === 'modified').length,
    added: files.filter((f) => f.status === 'added').length,
    removed: files.filter((f) => f.status === 'removed').length,
  };

  return (
    <div className="page page-wide">
      <nav className="crumbs" aria-label="Breadcrumb">
        <a href={href({ page: 'charts' })}>Charts</a>
        <Icon name="chevron" />
        <a href={href({ page: 'chart', name: route.name })}>{route.name}</a>
        <Icon name="chevron" />
        <span aria-current="page">Compare</span>
      </nav>

      <div className="compare-head">
        <h1>Compare {route.name}</h1>
        <div className="compare-picker">
          <label className="field field-inline">
            <span className="field-label">From</span>
            <select value={from ?? ''} onChange={(e) => go({ from: e.target.value, file: undefined })}>
              {versions.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-icon" onClick={() => go({ from: to, to: from })} aria-label="Swap versions" title="Swap">
            <Icon name="swap" />
          </button>
          <label className="field field-inline">
            <span className="field-label">To</span>
            <select value={to ?? ''} onChange={(e) => go({ to: e.target.value, file: undefined })}>
              {versions.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version}
                </option>
              ))}
            </select>
          </label>
        </div>
        {fromMeta && toMeta && (
          <p className="lede">
            {from === to
              ? 'Pick two different versions.'
              : <>
                  {apart === 1 ? 'Consecutive releases' : `${apart} releases apart`}
                  {days !== null && `, published ${days === 0 ? 'the same day' : plural(days, 'day') + ' apart'}`} ({formatDate(fromMeta.created)} and {formatDate(toMeta.created)}).
                  {fromIdx < toIdx && ' The “from” version is the newer one, so the changes read backwards.'}
                </>}
          </p>
        )}
      </div>

      <div className="chart-body">
        <aside className="chart-rail" aria-label="Versions">
          <div className="rail-head">
            <h2>Versions</h2>
          </div>
          <ReleaseRail
            label={`Versions of ${route.name}`}
            versions={versions}
            range={from && to ? { from, to } : undefined}
            linkFor={(v) => href({ page: 'chart', name: route.name, version: v })}
            extra={(v) => (
              <span className="rail-set">
                <button type="button" className="btn btn-xs" disabled={v.version === from} onClick={() => go({ from: v.version, file: undefined })} aria-label={`Compare from ${v.version}`}>
                  From
                </button>
                <button type="button" className="btn btn-xs" disabled={v.version === to} onClick={() => go({ to: v.version, file: undefined })} aria-label={`Compare to ${v.version}`}>
                  To
                </button>
              </span>
            )}
          />
        </aside>

        <section className="chart-main compare-main">
          {(!fromMeta || !toMeta) && from && to && (
            <ErrorPanel error={new Error(`Version ${!fromMeta ? from : to} of ${route.name} does not exist.`)} />
          )}
          {result.error && <ErrorPanel title="Could not compare the packages" error={result.error} onRetry={result.reload} />}
          {result.loading && !result.data && fromMeta && toMeta && <Loading>Downloading both packages…</Loading>}
          {result.data && fromMeta && toMeta && (
            <>
              <MetadataChanges from={result.data.from} to={result.data.to} />

              <section className="compare-files" aria-label="Files">
                <div className="section-head">
                  <h2>
                    {changedFiles.length === 0 ? 'No file changed' : `${plural(changedFiles.length, 'file')} changed`}
                  </h2>
                  <span className="status-counts">
                    {counts.modified > 0 && <span className="st st-modified">{counts.modified} changed</span>}
                    {counts.added > 0 && <span className="st st-added">{counts.added} added</span>}
                    {counts.removed > 0 && <span className="st st-removed">{counts.removed} removed</span>}
                  </span>
                  <label className="check">
                    <input type="checkbox" checked={showUnchanged} onChange={(e) => setShowUnchanged(e.target.checked)} />
                    Show {plural(files.length - changedFiles.length, 'unchanged file')}
                  </label>
                </div>
                <ul className="file-changes">
                  {listed.map((f) => (
                    <li key={f.path}>
                      <button
                        type="button"
                        className={`file-change ${f.path === selected ? 'is-selected' : ''}`}
                        aria-current={f.path === selected ? 'true' : undefined}
                        onClick={() => go({ file: f.path }, true)}
                      >
                        <span className={`st st-${f.status}`}>{STATUS_LABEL[f.status]}</span>
                        <span className="file-change-path">{f.path}</span>
                        <span className="muted small">
                          {f.status === 'modified'
                            ? `${formatBytes(f.oldSize)} → ${formatBytes(f.newSize)}`
                            : formatBytes(f.newSize ?? f.oldSize)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>

              {selected && (
                <FileDiff
                  key={`${from}|${to}|${selected}`}
                  name={route.name}
                  from={from!}
                  to={to!}
                  path={selected}
                  status={files.find((f) => f.path === selected)!.status}
                  mode={mode}
                  setMode={(m) => {
                    setMode(m);
                    localStorage.setItem('cmweb.diff', m);
                  }}
                  fullFile={fullFile}
                  setFullFile={setFullFile}
                />
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function MetadataChanges({ from, to }: { from: ChartVersion; to: ChartVersion }) {
  const fields = useMemo(() => metadataChanges(from, to), [from, to]);
  const deps = useMemo(() => dependencyChanges(from, to), [from, to]);
  if (fields.length === 0 && deps.length === 0) {
    return <p className="muted">Chart.yaml only changed its version number.</p>;
  }
  return (
    <section className="meta-changes" aria-label="Chart.yaml changes">
      <h2>Chart.yaml changes</h2>
      <table className="mini-table changes-table">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">{from.version}</th>
            <th scope="col">{to.version}</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((c) => (
            <tr key={c.key}>
              <th scope="row">{c.key}</th>
              <td className="old">{c.from || <span className="muted">not set</span>}</td>
              <td className="new">{c.to || <span className="muted">not set</span>}</td>
            </tr>
          ))}
          {deps.map((d) => (
            <tr key={`dep-${d.name}`}>
              <th scope="row">
                dependency <span className="dep-name">{d.name}</span>
              </th>
              <td className="old">{d.from ?? <span className="muted">not used</span>}</td>
              <td className="new">{d.to ?? <span className="muted">removed</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface DiffProps {
  name: string;
  from: string;
  to: string;
  path: string;
  status: FileStatus;
  mode: 'unified' | 'split';
  setMode: (m: 'unified' | 'split') => void;
  fullFile: boolean;
  setFullFile: (v: boolean) => void;
}

function FileDiff({ name, from, to, path, status, mode, setMode, fullFile, setFullFile }: DiffProps) {
  const { api } = useEndpoints();
  const contents = useAsync(async () => {
    const [a, b] = await Promise.all([
      status === 'added' ? null : api!.file(name, from, path),
      status === 'removed' ? null : api!.file(name, to, path),
    ]);
    return { a, b };
  }, [api, name, from, to, path, status]);

  const stats = useMemo(() => {
    const { a, b } = contents.data ?? {};
    if (!contents.data || a?.binary || b?.binary) return null;
    return countChanges(a?.content ?? '', b?.content ?? '');
  }, [contents.data]);

  return (
    <section className="file-diff" aria-label={`Changes in ${path}`}>
      <div className="file-bar file-bar-sticky">
        <span className="file-path">{path}</span>
        {stats && (
          <span className="diff-stats">
            <span className="plus">+{stats.added}</span> <span className="minus">−{stats.removed}</span>
          </span>
        )}
        <span className="file-bar-actions">
          <label className="check">
            <input type="checkbox" checked={fullFile} onChange={(e) => setFullFile(e.target.checked)} />
            Whole file
          </label>
          <span className="segmented" role="group" aria-label="Diff layout">
            <button type="button" aria-pressed={mode === 'unified'} onClick={() => setMode('unified')}>
              Unified
            </button>
            <button type="button" aria-pressed={mode === 'split'} onClick={() => setMode('split')}>
              Side by side
            </button>
          </span>
        </span>
      </div>
      {contents.error && <ErrorPanel error={contents.error} onRetry={contents.reload} />}
      {!contents.data && !contents.error && <Loading>Reading both versions…</Loading>}
      {contents.data &&
        (contents.data.a?.binary || contents.data.b?.binary ? (
          <p className="muted pad">This is a binary file, so its changes cannot be shown.</p>
        ) : (
          <div className="diff-wrap">
            <DiffView
              oldText={contents.data.a?.content ?? ''}
              newText={contents.data.b?.content ?? ''}
              mode={mode}
              fullFile={fullFile}
            />
          </div>
        ))}
    </section>
  );
}
