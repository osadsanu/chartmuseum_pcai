import { useState, type FormEvent } from 'react';
import { BrandMark } from '../components/TopBar';
import { Icon } from '../components/Icon';
import { ConfirmDialog, Spinner } from '../components/ui';
import { createApi, type RepoInfo } from '../lib/api';
import {
  isClusterAddress,
  loadSecrets,
  newId,
  normalizeUrl,
  validateUrl,
  type AuthType,
  type Endpoint,
} from '../lib/endpoints';
import { plural } from '../lib/format';
import { navigate } from '../lib/router';
import { useEndpoints, useToast } from '../lib/state';

const PCAI_EXAMPLE = 'http://chartmuseum.ez-chartmuseum-ns.svc.cluster.local:8080';

export function EndpointsPage({ editId }: { editId?: string }) {
  const { endpoints, active, setActive, removeEndpoint, config } = useEndpoints();
  const toast = useToast();
  const [editing, setEditing] = useState<string | null>(editId ?? (endpoints.length === 0 ? 'new' : null));
  const [removing, setRemoving] = useState<Endpoint | null>(null);
  const canAdd = config?.allowCustomUrls !== false;
  const welcome = endpoints.length === 0;

  if (welcome) {
    return (
      <div className="page welcome">
        <div className="welcome-head">
          <BrandMark />
          <h1>Connect to a ChartMuseum</h1>
          <p className="lede">
            Enter the address of the ChartMuseum server to browse its Helm charts. In HPE Private Cloud AI the
            built-in ChartMuseum usually answers at <code>{PCAI_EXAMPLE}</code>.
          </p>
        </div>
        {canAdd ? (
          <EndpointForm onDone={() => navigate({ page: 'charts' })} />
        ) : (
          <p className="error-text">This web server has no ChartMuseum configured and does not allow adding one. Ask its administrator to set CHARTMUSEUM_URL.</p>
        )}
      </div>
    );
  }

  const editingEndpoint = endpoints.find((e) => e.id === editing);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Endpoints</h1>
          <p className="lede">The ChartMuseum servers you can switch between. They are saved in this browser.</p>
        </div>
        {canAdd && editing !== 'new' && (
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" /> Add endpoint
          </button>
        )}
      </div>

      {editing === 'new' && (
        <section className="panel">
          <h2>New endpoint</h2>
          <EndpointForm onDone={() => navigate({ page: 'charts' })} onCancel={() => setEditing(null)} />
        </section>
      )}

      <ul className="endpoint-list">
        {endpoints.map((e) => (
          <li key={e.id} className={`endpoint ${e.id === active?.id ? 'is-active' : ''}`}>
            {editing === e.id && editingEndpoint && !e.server ? (
              <section className="panel">
                <h2>Edit {e.name}</h2>
                <EndpointForm initial={editingEndpoint} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
              </section>
            ) : (
              <>
                <div className="endpoint-main">
                  <div className="endpoint-title">
                    <strong>{e.name}</strong>
                    {e.id === active?.id && <span className="tag tag-accent">In use</span>}
                    {e.server && <span className="tag">Set by the server</span>}
                  </div>
                  <div className="endpoint-url break">
                    {e.url}
                    {e.repo && <span className="muted"> repository {e.repo}</span>}
                  </div>
                  <div className="muted small">
                    {e.server
                      ? config?.defaultEndpoint?.hasCredentials
                        ? 'Signs in with credentials stored on the web server.'
                        : 'Anonymous access.'
                      : e.authType === 'basic'
                        ? `Signs in as ${e.username}.`
                        : e.authType === 'bearer'
                          ? 'Signs in with a bearer token.'
                          : 'Anonymous access.'}
                    {e.insecure && ' TLS certificate not verified.'}
                  </div>
                </div>
                <div className="endpoint-actions">
                  {e.id !== active?.id && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setActive(e.id);
                        toast('info', `Using ${e.name}.`);
                        navigate({ page: 'charts' });
                      }}
                    >
                      Use
                    </button>
                  )}
                  {!e.server && (
                    <>
                      <button type="button" className="btn btn-sm btn-quiet" onClick={() => setEditing(e.id)}>
                        <Icon name="edit" /> Edit
                      </button>
                      <button type="button" className="btn btn-sm btn-quiet btn-danger-text" onClick={() => setRemoving(e)}>
                        <Icon name="trash" /> Remove
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name}?`}
        confirmLabel="Remove endpoint"
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) {
            removeEndpoint(removing.id);
            toast('info', `Removed ${removing.name}. Its charts are not affected.`);
          }
          setRemoving(null);
        }}
      >
        <p>This only removes the address and its credentials from this browser. The charts on the server are not touched.</p>
      </ConfirmDialog>
    </div>
  );
}

interface FormProps {
  initial?: Endpoint;
  onDone: () => void;
  onCancel?: () => void;
}

function EndpointForm({ initial, onDone, onCancel }: FormProps) {
  const { saveEndpoint, setActive } = useEndpoints();
  const toast = useToast();
  const secrets = initial ? loadSecrets(initial.id) : {};
  const [name, setName] = useState(initial?.name ?? '');
  const [url, setUrl] = useState(initial?.url ?? '');
  const [repo, setRepo] = useState(initial?.repo ?? '');
  const [authType, setAuthType] = useState<AuthType>(initial?.authType ?? 'none');
  const [username, setUsername] = useState(initial?.username ?? '');
  const [password, setPassword] = useState(secrets.password ?? '');
  const [token, setToken] = useState(secrets.token ?? '');
  const [insecure, setInsecure] = useState(initial?.insecure ?? false);
  const [remember, setRemember] = useState(initial?.remember ?? false);
  const [advanced, setAdvanced] = useState(Boolean(initial?.repo || initial?.insecure));
  const [urlError, setUrlError] = useState<string | null>(null);
  const [test, setTest] = useState<{ state: 'idle' | 'running' | 'ok' | 'fail'; info?: RepoInfo; message?: string }>({ state: 'idle' });

  const build = (): Endpoint => {
    const normalized = normalizeUrl(url);
    let fallbackName = 'ChartMuseum';
    try {
      fallbackName = new URL(normalized).hostname.split('.')[0];
    } catch {
      /* invalid, caught by validation */
    }
    return {
      id: initial?.id ?? newId(),
      name: name.trim() || fallbackName,
      url: normalized,
      repo: repo.trim().replace(/^\/+|\/+$/g, ''),
      authType,
      username: authType === 'basic' ? username.trim() : '',
      insecure,
      remember,
    };
  };

  const currentSecrets = () => ({
    password: authType === 'basic' ? password : undefined,
    token: authType === 'bearer' ? token.trim() : undefined,
  });

  const runTest = async () => {
    const error = validateUrl(url);
    setUrlError(error);
    if (error) return;
    setTest({ state: 'running' });
    try {
      const info = await createApi({ ...build(), id: '__test__' }, currentSecrets()).info();
      setTest({ state: 'ok', info });
    } catch (e) {
      setTest({ state: 'fail', message: (e as Error).message });
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const error = validateUrl(url);
    setUrlError(error);
    if (error) return;
    const endpoint = build();
    saveEndpoint(endpoint, currentSecrets());
    setActive(endpoint.id);
    toast('success', initial ? `Saved ${endpoint.name}.` : `Added ${endpoint.name}.`);
    onDone();
  };

  return (
    <form className="endpoint-form" onSubmit={submit} noValidate>
      <label className="field">
        <span className="field-label">Server address</span>
        <input
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setUrlError(null);
            setTest({ state: 'idle' });
          }}
          placeholder={PCAI_EXAMPLE}
          spellCheck={false}
          autoComplete="url"
          inputMode="url"
          required
          aria-invalid={urlError ? true : undefined}
          aria-describedby="url-help"
          autoFocus={!initial}
        />
        {urlError ? (
          <span className="field-error" id="url-help">
            {urlError}
          </span>
        ) : (
          <span className="field-help" id="url-help">
            The ChartMuseum base address, as you would give it to <code>helm repo add</code>.
            {isClusterAddress(url) && ' This is an in-cluster address: it works when this site runs in the same cluster.'}
          </span>
        )}
      </label>

      <label className="field">
        <span className="field-label">Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: PCAI production" />
      </label>

      <fieldset className="field">
        <legend className="field-label">Sign-in</legend>
        <div className="segmented" role="radiogroup" aria-label="Sign-in method">
          {(
            [
              ['none', 'Anonymous'],
              ['basic', 'Username and password'],
              ['bearer', 'Bearer token'],
            ] as [AuthType, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={authType === value}
              onClick={() => {
                setAuthType(value);
                setTest({ state: 'idle' });
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      {authType === 'basic' && (
        <div className="field-row">
          <label className="field">
            <span className="field-label">Username</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" spellCheck={false} />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
        </div>
      )}
      {authType === 'bearer' && (
        <label className="field">
          <span className="field-label">Token</span>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
      )}
      {authType !== 'none' && (
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember the {authType === 'basic' ? 'password' : 'token'} in this browser (otherwise it is forgotten when the tab closes)
        </label>
      )}

      <button type="button" className="link-button" aria-expanded={advanced} onClick={() => setAdvanced((a) => !a)}>
        <Icon name={advanced ? 'chevronDown' : 'chevron'} size={14} /> More options
      </button>
      {advanced && (
        <div className="advanced">
          <label className="field">
            <span className="field-label">Repository path</span>
            <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="org/repo" spellCheck={false} />
            <span className="field-help">Only for multitenant servers started with --depth. Leave empty otherwise.</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={insecure} onChange={(e) => setInsecure(e.target.checked)} />
            Skip TLS certificate verification (for self-signed certificates)
          </label>
        </div>
      )}

      <div className={`test-result test-${test.state}`} role="status" aria-live="polite">
        {test.state === 'ok' && test.info && (
          <>
            <Icon name="check" /> Connected
            {test.info.serverVersion ? ` to ChartMuseum ${test.info.serverVersion}` : ''}: {plural(test.info.charts, 'chart')},{' '}
            {plural(test.info.versions, 'version')}.
          </>
        )}
        {test.state === 'fail' && (
          <>
            <Icon name="warning" /> {test.message}
          </>
        )}
      </div>

      <div className="form-actions">
        <button type="submit" className="btn btn-primary">
          {initial ? 'Save changes' : 'Add endpoint'}
        </button>
        <button type="button" className="btn" onClick={() => void runTest()} disabled={test.state === 'running'}>
          {test.state === 'running' ? <Spinner /> : <Icon name="server" />} Test connection
        </button>
        {onCancel && (
          <button type="button" className="btn btn-quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

