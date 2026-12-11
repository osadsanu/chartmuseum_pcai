import { useEffect, useState } from 'react';
import { ChartIcon } from '../components/ChartIcon';
import { FileTree } from '../components/FileTree';
import { FileViewer } from '../components/FileViewer';
import { Icon } from '../components/Icon';
import { ReleaseRail } from '../components/ReleaseRail';
import { ConfirmDialog, CopyButton, Empty, ErrorPanel, Loading, Spinner } from '../components/ui';
import type { ChartVersion, PackageListing } from '../lib/api';
import { formatBytes, formatDateTime, plural, relativeTime, safeHttpUrl } from '../lib/format';
import { saveBlob, useAsync } from '../lib/hooks';
import { href, navigate, type Route } from '../lib/router';
import { KIND_LABEL, releaseKinds, type ChangeKind } from '../lib/semver';
import { useEndpoints, useRepo, useToast } from '../lib/state';

type ChartRoute = Extract<Route, { page: 'chart' }>;

export function ChartPage({ route }: { route: ChartRoute }) {
  const { charts, error, refresh, changed } = useRepo();
  const { api, config } = useEndpoints();
  const toast = useToast();
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  const versions = charts?.[route.name];
  const selected = route.version ?? versions?.[0]?.version;
  const index = versions?.findIndex((v) => v.version === selected) ?? -1;
  const meta = index >= 0 ? versions![index] : undefined;
  const latest = versions?.[0];

  useEffect(() => setChecked(new Set()), [route.name]);

  if (error && !charts) return <div className="page"><ErrorPanel error={error} onRetry={() => void refresh()} /></div>;
  if (!charts) return <div className="page"><Loading>Loading {route.name}…</Loading></div>;
  if (!versions || versions.length === 0) {
    return (
      <div className="page">
        <Empty title={`There is no chart called “${route.name}”`} action={<a className="btn" href={href({ page: 'charts' })}>Show all charts</a>}>
          It may have been deleted, or the name is misspelled.
        </Empty>
      </div>
    );
  }

  const toggle = (version: string) =>
    setChecked((set) => {
      const next = new Set(set);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      return next;
    });

  const checkedList = versions.filter((v) => checked.has(v.version)).map((v) => v.version);
  const compareLink =
    checkedList.length === 2
      ? href({ page: 'compare', name: route.name, from: checkedList[1], to: checkedList[0] })
      : null;

  const runDelete = async () => {
    if (!pendingDelete || !api) return;
    setDeleting(true);
    const failed: string[] = [];
    let lastError = '';
    for (const version of pendingDelete) {
      try {
        await api.remove(route.name, version);
      } catch (e) {
        failed.push(version);
        lastError = (e as Error).message;
      }
    }
    const removed = pendingDelete.filter((v) => !failed.includes(v));
    setDeleting(false);
    setPendingDelete(null);
    setChecked(new Set());
    if (removed.length) toast('success', `Deleted ${route.name} ${removed.join(', ')}.`);
    if (failed.length) toast('error', `Could not delete ${failed.join(', ')}: ${lastError}`);
    await changed(route.name);
    if (removed.length === versions.length) navigate({ page: 'charts' }, true);
    else if (selected && removed.includes(selected)) navigate({ page: 'chart', name: route.name }, true);
  };

  const deletingAll = pendingDelete?.length === versions.length;
  const home = safeHttpUrl(latest?.home);

  return (
    <div className="page page-wide">
      <nav className="crumbs" aria-label="Breadcrumb">
        <a href={href({ page: 'charts' })}>Charts</a>
        <Icon name="chevron" />
        <span aria-current="page">{route.name}</span>
      </nav>

      <header className="chart-head">
        <ChartIcon name={route.name} icon={latest?.icon} size={56} />
        <div className="chart-head-text">
          <h1>{route.name}</h1>
          {latest?.description && <p className="lede">{latest.description}</p>}
          <p className="chart-head-meta">
            <span>{plural(versions.length, 'version')}</span>
            <span>Latest {latest?.version}</span>
            {latest?.created && <span>Updated {relativeTime(latest.created)}</span>}
            {home && (
              <a href={home} target="_blank" rel="noopener noreferrer">
                Home page <Icon name="external" size={12} />
              </a>
            )}
          </p>
          {latest?.keywords && latest.keywords.length > 0 && (
            <ul className="keywords" aria-label="Keywords">
              {latest.keywords.map((k) => (
                <li key={String(k)}>{String(k)}</li>
              ))}
            </ul>
          )}
        </div>
        {!config?.readOnly && (
          <button type="button" className="btn btn-quiet btn-danger-text" onClick={() => setPendingDelete(versions.map((v) => v.version))}>
            <Icon name="trash" /> Delete chart
          </button>
        )}
      </header>

      <div className="chart-body">
        <aside className="chart-rail" aria-label="Versions">
          <div className="rail-head">
            <h2>Versions</h2>
            <span className="rail-legend" aria-hidden="true">
              <span className="legend-node kind-major" /> major
              <span className="legend-node kind-minor" /> minor
              <span className="legend-node kind-patch" /> patch
            </span>
          </div>
          <div className={`selection-bar ${checkedList.length ? 'is-active' : ''}`}>
            {checkedList.length === 0 ? (
              <span className="muted">Tick two versions to compare them.</span>
            ) : (
              <>
                <span className="selection-count">{checkedList.length} selected</span>
                {compareLink ? (
                  <a className="btn btn-sm btn-primary" href={compareLink}>
                    <Icon name="compare" /> Compare
                  </a>
                ) : (
                  <span className="muted small">{checkedList.length === 1 ? 'Tick one more to compare' : ''}</span>
                )}
                {!config?.readOnly && (
                  <button type="button" className="btn btn-sm btn-quiet btn-danger-text" onClick={() => setPendingDelete(checkedList)}>
                    <Icon name="trash" /> Delete
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-quiet btn-icon-sm"
                  onClick={() => setChecked(new Set())}
                  aria-label="Clear the selection"
                  title="Clear the selection"
                >
                  <Icon name="close" />
                </button>
              </>
            )}
          </div>
          <ReleaseRail
            label={`Versions of ${route.name}, newest first`}
            versions={versions}
            selected={selected}
            checked={checked}
            onToggle={toggle}
            range={checkedList.length === 2 ? { from: checkedList[1], to: checkedList[0] } : undefined}
            linkFor={(v) => href({ page: 'chart', name: route.name, version: v, tab: route.tab, file: route.tab === 'files' ? route.file : undefined })}
          />
        </aside>

        <section className="chart-main" aria-label={`Version ${selected}`}>
          {meta ? (
            <VersionPanel
              key={`${meta.version}-${meta.digest}`}
              meta={meta}
              previous={versions[index + 1]}
              kind={releaseKinds(versions.map((v) => v.version))[index]}
              route={route}
              onDelete={() => setPendingDelete([meta.version])}
            />
          ) : (
            <Empty title={`Version ${route.version} was not found`} action={<a className="btn" href={href({ page: 'chart', name: route.name })}>Show the latest version</a>}>
              It may have been deleted.
            </Empty>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={deletingAll ? `Delete the ${route.name} chart?` : `Delete ${plural(pendingDelete?.length ?? 0, 'version')} of ${route.name}?`}
        confirmLabel={deletingAll ? 'Delete chart' : pendingDelete?.length === 1 ? 'Delete version' : 'Delete versions'}
        danger
        busy={deleting}
        typeToConfirm={deletingAll ? route.name : undefined}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void runDelete()}
      >
        {deletingAll ? (
          <p>
            {versions.length === 1
              ? 'Its only version will be removed from the repository, with its provenance file.'
              : `All ${versions.length} versions will be removed from the repository, with their provenance files.`}{' '}
            Anyone installing this chart from here will get an error. This cannot be undone.
          </p>
        ) : (
          <>
            <p>These versions will be removed from the repository, with their provenance files. This cannot be undone.</p>
            <ul className="delete-list">
              {pendingDelete?.map((v) => (
                <li key={v}>
                  {route.name} <strong>{v}</strong>
                </li>
              ))}
            </ul>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}

// ---------------------------------------------------------------- version panel

const TABS = [
  { id: 'readme', label: 'README' },
  { id: 'values', label: 'Values' },
  { id: 'files', label: 'Files' },
  { id: 'chart', label: 'Chart.yaml' },
] as const;

interface PanelProps {
  meta: ChartVersion;
  previous?: ChartVersion;
  kind: ChangeKind;
  route: ChartRoute;
  onDelete: () => void;
}

function VersionPanel({ meta, previous, kind, route, onDelete }: PanelProps) {
  const { api, config } = useEndpoints();
  const toast = useToast();
  const [busy, setBusy] = useState<'' | 'download' | 'prov'>('');
  const listing = useAsync(() => api!.files(meta.name || route.name, meta.version), [api, route.name, meta.version]);
  const name = route.name;
  const hasReadme = listing.data?.files.some((f) => f.path === 'README.md');
  const knownTab = TABS.some((t) => t.id === route.tab);
  const tab = knownTab ? route.tab : listing.data && !hasReadme ? 'values' : 'readme';

  const download = async (what: 'download' | 'prov') => {
    if (!api) return;
    setBusy(what);
    try {
      const { blob, filename } = await api.download(name, meta.version, what);
      saveBlob(blob, filename);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const tabLink = (id: string) => href({ page: 'chart', name, version: meta.version, tab: id });

  return (
    <div className="version-panel">
      <div className="version-head">
        <div className="version-title-row">
          <h2 className="version-title">{meta.version}</h2>
          <span className={`tag kind-tag kind-${kind}`}>{KIND_LABEL[kind]}</span>
          {meta.deprecated && <span className="tag tag-warn">Deprecated</span>}
        </div>
        <dl className="facts">
          {meta.appVersion && (
            <div>
              <dt>App version</dt>
              <dd>{meta.appVersion}</dd>
            </div>
          )}
          <div>
            <dt>Published</dt>
            <dd title={formatDateTime(meta.created)}>{formatDateTime(meta.created) || 'Unknown'}</dd>
          </div>
          {listing.data && (
            <div>
              <dt>Package</dt>
              <dd>
                {formatBytes(listing.data.size)}, {plural(listing.data.files.length, 'file')}
              </dd>
            </div>
          )}
          {meta.digest && (
            <div>
              <dt>Digest</dt>
              <dd className="digest">
                <span title={meta.digest}>{meta.digest.slice(0, 12)}</span>
                <CopyButton text={meta.digest} label="Copy digest" />
              </dd>
            </div>
          )}
        </dl>
        <div className="version-actions">
          <button type="button" className="btn btn-primary" onClick={() => void download('download')} disabled={busy !== ''}>
            {busy === 'download' ? <Spinner /> : <Icon name="download" />} Download .tgz
          </button>
          <button type="button" className="btn" onClick={() => void download('prov')} disabled={busy !== ''} title="Download the provenance (signature) file, if the chart was signed">
            {busy === 'prov' ? <Spinner /> : <Icon name="shield" />} Provenance
          </button>
          {previous && (
            <a className="btn" href={href({ page: 'compare', name, from: previous.version, to: meta.version })}>
              <Icon name="compare" /> Compare with {previous.version}
            </a>
          )}
          {!config?.readOnly && (
            <button type="button" className="btn btn-quiet btn-danger-text" onClick={onDelete}>
              <Icon name="trash" /> Delete version
            </button>
          )}
        </div>
      </div>

      <nav className="tabs" aria-label="Version details">
        {TABS.map((t) => (
          <a key={t.id} href={tabLink(t.id)} className={tab === t.id ? 'is-active' : ''} aria-current={tab === t.id ? 'page' : undefined}>
            {t.label}
          </a>
        ))}
      </nav>

      <div className="tab-body">
        {listing.error ? (
          <ErrorPanel title="Could not open the package" error={listing.error} onRetry={listing.reload} />
        ) : tab === 'readme' ? (
          !listing.data ? (
            <Loading>Opening the package…</Loading>
          ) : !hasReadme ? (
            <p className="muted pad">This version has no README.</p>
          ) : (
            <FileViewer name={name} version={meta.version} path="README.md" rendered />
          )
        ) : tab === 'values' ? (
          <ValuesTab name={name} meta={meta} listing={listing.data} />
        ) : tab === 'files' ? (
          <FilesTab name={name} meta={meta} listing={listing.data} file={route.file} />
        ) : (
          <ChartYamlTab name={name} meta={meta} />
        )}
      </div>
    </div>
  );
}

function ValuesTab({ name, meta, listing }: { name: string; meta: ChartVersion; listing?: PackageListing }) {
  if (!listing) return <Loading>Opening the package…</Loading>;
  const hasValues = listing.files.some((f) => f.path === 'values.yaml');
  const hasSchema = listing.files.some((f) => f.path === 'values.schema.json');
  if (!hasValues) return <p className="muted pad">This chart has no values.yaml: it takes no configuration.</p>;
  return (
    <>
      <p className="tab-intro">
        The default configuration. Copy it, change what you need, and pass it to <code>helm install -f</code>.
        {hasSchema && (
          <>
            {' '}
            Values are validated against{' '}
            <a href={href({ page: 'chart', name, version: meta.version, tab: 'files', file: 'values.schema.json' })}>values.schema.json</a>.
          </>
        )}
      </p>
      <FileViewer name={name} version={meta.version} path="values.yaml" maxHeight="70vh" />
    </>
  );
}

function FilesTab({ name, meta, listing, file }: { name: string; meta: ChartVersion; listing?: PackageListing; file?: string }) {
  if (!listing) return <Loading>Opening the package…</Loading>;
  const current = file && listing.files.some((f) => f.path === file) ? file : listing.files[0]?.path;
  return (
    <div className="files-layout">
      <FileTree
        files={listing.files}
        selected={current}
        onSelect={(path) => navigate({ page: 'chart', name, version: meta.version, tab: 'files', file: path }, true)}
      />
      <div className="files-view">
        {current ? <FileViewer key={current} name={name} version={meta.version} path={current} rendered maxHeight="72vh" /> : <p className="muted pad">The package is empty.</p>}
      </div>
    </div>
  );
}

function ChartYamlTab({ name, meta }: { name: string; meta: ChartVersion }) {
  const deps = Array.isArray(meta.dependencies) ? meta.dependencies : [];
  const maintainers = Array.isArray(meta.maintainers) ? meta.maintainers : [];
  const sources = (Array.isArray(meta.sources) ? meta.sources : []).map(safeHttpUrl).filter(Boolean) as string[];
  return (
    <div className="chartyaml">
      {(deps.length > 0 || maintainers.length > 0 || sources.length > 0) && (
        <div className="chartyaml-facts">
          {deps.length > 0 && (
            <section>
              <h3>Dependencies</h3>
              <table className="mini-table">
                <thead>
                  <tr>
                    <th scope="col">Chart</th>
                    <th scope="col">Version</th>
                    <th scope="col">Repository</th>
                  </tr>
                </thead>
                <tbody>
                  {deps.map((d, i) => (
                    <tr key={i}>
                      <td>
                        {d.name}
                        {d.alias ? <span className="muted"> as {d.alias}</span> : null}
                        {d.condition ? <div className="muted small">if {d.condition}</div> : null}
                      </td>
                      <td className="ver">{d.version}</td>
                      <td className="muted break">{d.repository}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {maintainers.length > 0 && (
            <section>
              <h3>Maintainers</h3>
              <ul className="plain-list">
                {maintainers.map((m, i) => {
                  const url = safeHttpUrl(m.url);
                  return (
                    <li key={i}>
                      {url ? (
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          {m.name}
                        </a>
                      ) : (
                        m.name
                      )}
                      {m.email && <span className="muted"> {m.email}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {sources.length > 0 && (
            <section>
              <h3>Sources</h3>
              <ul className="plain-list">
                {sources.map((s) => (
                  <li key={s}>
                    <a href={s} target="_blank" rel="noopener noreferrer" className="break">
                      {s}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <FileViewer name={name} version={meta.version} path="Chart.yaml" maxHeight="60vh" />
    </div>
  );
}
