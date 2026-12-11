import { useState } from 'react';
import { CodeView } from '../components/CodeView';
import { Icon } from '../components/Icon';
import { Command, ErrorPanel, Loading, Spinner } from '../components/ui';
import { isClusterAddress, repoAlias, repoUrl } from '../lib/endpoints';
import { formatDateTime, relativeTime } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { href } from '../lib/router';
import { useEndpoints } from '../lib/state';

const API_ROUTES: [string, string, string][] = [
  ['GET', '/api/charts', 'Every chart with all its versions (Charts page)'],
  ['GET', '/api/charts/<name>', 'All versions of one chart (release rail)'],
  ['GET', '/api/charts/<name>/<version>', 'One version’s metadata'],
  ['GET', '/charts/<name>-<version>.tgz', 'The package: download, file browser, compare'],
  ['GET', '/charts/<name>-<version>.tgz.prov', 'The provenance (signature) file'],
  ['POST', '/api/charts', 'Upload a package, with ?force to replace a version'],
  ['DELETE', '/api/charts/<name>/<version>', 'Delete a version and its provenance file'],
  ['GET', '/index.yaml', 'The Helm repository index'],
  ['GET', '/health', 'Server health'],
  ['GET', '/info', 'Server version'],
];

function tenantPath(path: string, repo: string): string {
  if (!repo || path === '/health' || path === '/info') return path;
  return path.startsWith('/api/') ? path.replace('/api/', `/api/${repo}/`) : `/${repo}${path}`;
}

function namespaceOf(url: string): string | null {
  try {
    const parts = new URL(url).hostname.split('.');
    return parts.length >= 3 && parts[2] === 'svc' ? parts[1] : null;
  } catch {
    return null;
  }
}

export function RepositoryPage() {
  const { api, active } = useEndpoints();
  const info = useAsync(() => api!.info(), [api]);
  const [index, setIndex] = useState<{ url: string; content: string } | null>(null);
  const [indexError, setIndexError] = useState<Error | null>(null);
  const [loadingIndex, setLoadingIndex] = useState(false);
  if (!active) return null;

  const url = repoUrl(active);
  const alias = repoAlias(active);
  const inCluster = isClusterAddress(url);
  const ns = namespaceOf(url);
  const service = (() => {
    try {
      return new URL(url).hostname.split('.')[0];
    } catch {
      return 'chartmuseum';
    }
  })();
  const port = (() => {
    try {
      return new URL(url).port || '8080';
    } catch {
      return '8080';
    }
  })();

  const loadIndex = async () => {
    setLoadingIndex(true);
    setIndexError(null);
    try {
      setIndex(await api!.index());
    } catch (e) {
      setIndexError(e as Error);
    } finally {
      setLoadingIndex(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{active.name}</h1>
          <p className="lede break">{url}</p>
        </div>
        <a className="btn" href={href({ page: 'endpoints' })}>
          <Icon name="server" /> Endpoints
        </a>
      </div>

      {info.error && <ErrorPanel title="Could not reach the server" error={info.error} onRetry={info.reload} />}
      {info.loading && !info.data && <Loading>Asking the server…</Loading>}
      {info.data && (
        <dl className="facts facts-grid">
          <div>
            <dt>Status</dt>
            <dd>
              <span className={`dot ${info.data.healthy === false ? 'dot-down' : 'dot-up'}`} aria-hidden="true" />{' '}
              {info.data.healthy === false ? 'Unhealthy' : 'Healthy'}
            </dd>
          </div>
          <div>
            <dt>ChartMuseum</dt>
            <dd>{info.data.serverVersion ?? 'Version not reported'}</dd>
          </div>
          <div>
            <dt>Contents</dt>
            <dd>
              {info.data.charts} charts, {info.data.versions} versions
            </dd>
          </div>
          <div>
            <dt>Last upload</dt>
            <dd title={formatDateTime(info.data.lastUpdated)}>{info.data.lastUpdated ? relativeTime(info.data.lastUpdated) : 'Never'}</dd>
          </div>
          <div>
            <dt>Sign-in</dt>
            <dd>{active.server ? 'Handled by this web server' : info.data.authenticated ? 'With credentials' : 'Anonymous'}</dd>
          </div>
        </dl>
      )}

      <section className="section">
        <h2>Use it with Helm</h2>
        <Command>{`helm repo add ${alias} ${url}${active.insecure ? ' --insecure-skip-tls-verify' : ''}`}</Command>
        <Command>{`helm search repo ${alias}/ --versions`}</Command>
        {inCluster && (
          <>
            <p className="note">
              This address only resolves inside the Kubernetes cluster. From a workstation with cluster access, forward a
              port to the service and use <code>http://localhost:{port}</code> instead:
            </p>
            <Command>{`kubectl -n ${ns ?? '<namespace>'} port-forward svc/${service} ${port}:${port}`}</Command>
          </>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Repository index</h2>
          {!index && (
            <button type="button" className="btn btn-sm" onClick={() => void loadIndex()} disabled={loadingIndex}>
              {loadingIndex ? <Spinner /> : <Icon name="book" />} Show index.yaml
            </button>
          )}
        </div>
        <p className="muted">The file Helm downloads on <code>helm repo update</code>. ChartMuseum generates it from the stored packages.</p>
        {indexError && <ErrorPanel error={indexError} onRetry={() => void loadIndex()} />}
        {index && <CodeView content={index.content} path="index.yaml" maxHeight="60vh" />}
      </section>

      <section className="section">
        <h2>ChartMuseum API used by this site</h2>
        <table className="mini-table api-table">
          <thead>
            <tr>
              <th scope="col">Method</th>
              <th scope="col">Path</th>
              <th scope="col">Used for</th>
            </tr>
          </thead>
          <tbody>
            {API_ROUTES.map(([method, path, what]) => (
              <tr key={method + path}>
                <td>
                  <span className={`method method-${method.toLowerCase()}`}>{method}</span>
                </td>
                <td className="code-cell">{tenantPath(path, active.repo)}</td>
                <td className="muted">{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
