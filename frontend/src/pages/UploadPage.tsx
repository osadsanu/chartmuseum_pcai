import { useRef, useState, type DragEvent } from 'react';
import { ChartIcon } from '../components/ChartIcon';
import { CodeView } from '../components/CodeView';
import { Icon } from '../components/Icon';
import { Command, Empty, Spinner } from '../components/ui';
import { ApiError, packageFolder, type InspectResult } from '../lib/api';
import { normalizeUrl, repoUrl } from '../lib/endpoints';
import { formatBytes, plural } from '../lib/format';
import { saveBlob } from '../lib/hooks';
import { href } from '../lib/router';
import { useEndpoints, useRepo, useToast } from '../lib/state';

type Status = 'packaging' | 'checking' | 'ready' | 'uploading' | 'done' | 'error';

interface Item {
  id: number;
  label: string;
  source: 'package' | 'folder';
  blob?: Blob;
  filename?: string;
  builtWith?: string;
  prov?: File;
  status: Status;
  info?: InspectResult;
  error?: string;
  force: boolean;
}

interface FolderFile {
  path: string;
  file: File;
}

const SKIP = /(^|\/)(\.git|\.DS_Store|Thumbs\.db)(\/|$)/;

function isPackage(name: string) {
  return /\.(tgz|tar\.gz)$/i.test(name);
}

function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    const next = () =>
      reader.readEntries((batch) => {
        if (!batch.length) resolve(all);
        else {
          all.push(...batch);
          next();
        }
      }, reject);
    next();
  });
}

async function walk(entry: FileSystemEntry, out: FolderFile[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    const path = entry.fullPath.replace(/^\/+/, '');
    if (!SKIP.test(path)) out.push({ path, file });
  } else if (entry.isDirectory) {
    if (SKIP.test(entry.fullPath)) return;
    const children = await readAllEntries((entry as FileSystemDirectoryEntry).createReader());
    for (const child of children) await walk(child, out);
  }
}

export function UploadPage() {
  const { api, active, config } = useEndpoints();
  const { changed } = useRepo();
  const toast = useToast();
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const nextId = useRef(1);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<Item[]>([]);
  itemsRef.current = items;

  const maxBytes = (config?.maxUploadMb ?? 50) * 1024 * 1024;

  if (config?.readOnly) {
    return (
      <div className="page">
        <Empty title="Uploads are turned off">This web server is read-only. Ask its administrator for write access.</Empty>
      </div>
    );
  }

  const update = (id: number, patch: Partial<Item>) =>
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));

  const inspect = async (id: number, blob: Blob, filename: string) => {
    if (!api) return;
    update(id, { status: 'checking' });
    try {
      const info = await api.inspect(blob, filename);
      update(id, { status: 'ready', info, error: undefined });
    } catch (e) {
      update(id, { status: 'error', error: (e as Error).message });
    }
  };

  const addPackage = (file: File) => {
    const id = nextId.current++;
    if (file.size > maxBytes) {
      setItems((list) => [...list, { id, label: file.name, source: 'package', status: 'error', force: false, error: `${file.name} is larger than ${config?.maxUploadMb} MB.` }]);
      return;
    }
    setItems((list) => [...list, { id, label: file.name, source: 'package', blob: file, filename: file.name, status: 'checking', force: false }]);
    void inspect(id, file, file.name);
  };

  const addFolder = async (label: string, files: FolderFile[]) => {
    const id = nextId.current++;
    setItems((list) => [...list, { id, label, source: 'folder', status: 'packaging', force: false }]);
    const total = files.reduce((n, f) => n + f.file.size, 0);
    if (total > maxBytes) {
      update(id, { status: 'error', error: `The folder is larger than ${config?.maxUploadMb} MB.` });
      return;
    }
    try {
      const pkg = await packageFolder(files);
      update(id, { blob: pkg.blob, filename: pkg.filename, builtWith: pkg.builtWith });
      await inspect(id, pkg.blob, pkg.filename);
    } catch (e) {
      update(id, { status: 'error', error: (e as Error).message });
    }
  };

  const addProv = (file: File) => {
    const base = file.name.replace(/\.prov$/i, '');
    const match = itemsRef.current.find(
      (i) => i.status !== 'done' && (i.filename === base || (i.info && `${i.info.metadata.name}-${i.info.metadata.version}.tgz` === base)),
    );
    if (!match) {
      toast('error', `Add ${base} before its provenance file ${file.name}.`);
      return;
    }
    update(match.id, { prov: file });
  };

  const addFiles = (files: File[]) => {
    const sorted = [...files].sort((a, b) => Number(a.name.endsWith('.prov')) - Number(b.name.endsWith('.prov')));
    for (const file of sorted) {
      if (isPackage(file.name)) addPackage(file);
      else if (/\.prov$/i.test(file.name)) {
        // Wait a tick so packages from the same drop are in the list.
        setTimeout(() => addProv(file), 0);
      } else toast('error', `${file.name} is not a chart package. Choose a .tgz file, a .prov file, or a chart folder.`);
    }
  };

  const onDrop = async (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    // Entries must be read synchronously, before the first await.
    const entries = Array.from(event.dataTransfer.items)
      .filter((i) => i.kind === 'file')
      .map((i) => i.webkitGetAsEntry?.() ?? null);
    const looseFiles = Array.from(event.dataTransfer.files);
    if (!entries.length || entries.some((e) => e === null)) {
      addFiles(looseFiles);
      return;
    }
    const plain: File[] = [];
    for (const entry of entries) {
      if (!entry) continue;
      if (entry.isDirectory) {
        const out: FolderFile[] = [];
        await walk(entry, out);
        void addFolder(entry.name, out);
      } else {
        plain.push(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)));
      }
    }
    addFiles(plain);
  };

  const onFolderPicked = (list: FileList | null) => {
    if (!list || !list.length) return;
    const files = Array.from(list)
      .map((file) => ({ path: file.webkitRelativePath || file.name, file }))
      .filter((f) => !SKIP.test(f.path));
    const label = files[0]?.path.split('/')[0] ?? 'folder';
    void addFolder(label, files);
  };

  const upload = async (item: Item) => {
    if (!api || !item.blob || !item.filename || !item.info) return;
    update(item.id, { status: 'uploading', error: undefined });
    const { name, version } = item.info.metadata;
    try {
      await api.upload(item.blob, item.filename, { prov: item.prov, force: item.force });
      update(item.id, { status: 'done' });
      toast('success', `Uploaded ${name} ${version}.`);
      await changed(name);
    } catch (e) {
      const conflict = e instanceof ApiError && e.status === 409;
      update(item.id, {
        status: 'ready',
        error: conflict
          ? item.force
            ? `The server refused to replace ${name} ${version}. It probably runs with --disable-force-overwrite: delete the version first, or upload a new version number.`
            : `${name} ${version} already exists. Tick “Replace the existing version” to overwrite it.`
          : (e as Error).message,
        info: conflict ? { ...item.info, exists: true } : item.info,
      });
    }
  };

  const ready = items.filter((i) => i.status === 'ready' && (!i.info?.exists || i.force));
  const uploadAll = async () => {
    for (const item of ready) await upload(item);
  };

  const url = active ? repoUrl(active) : 'http://chartmuseum:8080';
  const apiUrl = active
    ? `${normalizeUrl(active.url)}/api/${active.repo ? active.repo.replace(/^\/+|\/+$/g, '') + '/' : ''}charts`
    : 'http://chartmuseum:8080/api/charts';

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Upload charts</h1>
          <p className="lede">
            Add packaged charts (.tgz) or chart folders. Each one is checked before anything is sent to{' '}
            <strong>{active?.name}</strong>.
          </p>
        </div>
        {ready.length > 1 && (
          <button type="button" className="btn btn-primary" onClick={() => void uploadAll()}>
            <Icon name="upload" /> Upload {ready.length} charts
          </button>
        )}
      </div>

      <div
        className={`dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={(e) => void onDrop(e)}
      >
        <Icon name="upload" size={28} />
        <p className="dropzone-title">Drop chart packages or chart folders here</p>
        <p className="muted">
          A .tgz made with <code>helm package</code>, a folder containing a Chart.yaml, and optionally the matching .prov
          signature. Up to {config?.maxUploadMb ?? 50} MB each.
        </p>
        <div className="row-actions">
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            <Icon name="file" /> Choose packages
          </button>
          <button type="button" className="btn" onClick={() => folderInput.current?.click()}>
            <Icon name="folder" /> Choose a chart folder
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".tgz,.tar.gz,.prov,application/gzip"
          multiple
          hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <input
          ref={folderInput}
          type="file"
          hidden
          {...({ webkitdirectory: '' } as Record<string, string>)}
          onChange={(e) => {
            onFolderPicked(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {items.length > 0 && (
        <ul className="upload-list">
          {items.map((item) => (
            <UploadCard
              key={item.id}
              item={item}
              onUpload={() => void upload(item)}
              onRemove={() => setItems((list) => list.filter((i) => i.id !== item.id))}
              onForce={(force) => update(item.id, { force, error: undefined })}
              onDropProv={() => update(item.id, { prov: undefined })}
            />
          ))}
        </ul>
      )}

      <section className="other-ways">
        <h2>Upload from a terminal</h2>
        <p className="muted">With curl, or with the Helm push plugin (<code>helm plugin install https://github.com/chartmuseum/helm-push</code>):</p>
        <Command>{`curl --data-binary "@mychart-0.1.0.tgz" ${apiUrl}`}</Command>
        <Command>{`helm cm-push ./mychart/ ${url}`}</Command>
      </section>
    </div>
  );
}

interface CardProps {
  item: Item;
  onUpload: () => void;
  onRemove: () => void;
  onForce: (force: boolean) => void;
  onDropProv: () => void;
}

const STATUS_TEXT: Record<Status, string> = {
  packaging: 'Packaging the folder…',
  checking: 'Checking…',
  ready: 'Ready',
  uploading: 'Uploading…',
  done: 'Uploaded',
  error: 'Cannot upload',
};

function UploadCard({ item, onUpload, onRemove, onForce, onDropProv }: CardProps) {
  const meta = item.info?.metadata;
  const busy = item.status === 'packaging' || item.status === 'checking' || item.status === 'uploading';
  const blocked = Boolean(item.info?.exists && !item.force);
  return (
    <li className={`upload-item status-${item.status}`}>
      {meta ? <ChartIcon name={meta.name} icon={meta.icon} size={40} /> : <span className="upload-placeholder"><Icon name={item.source === 'folder' ? 'folder' : 'file'} size={20} /></span>}
      <div className="upload-main">
        <div className="upload-title">
          {meta ? (
            <>
              <strong>{meta.name}</strong> <span className="ver">{meta.version}</span>
              {meta.appVersion && <span className="muted"> app {meta.appVersion}</span>}
            </>
          ) : (
            <strong>{item.label}</strong>
          )}
          <span className={`pill pill-${item.status}`}>
            {busy && <Spinner />}
            {STATUS_TEXT[item.status]}
          </span>
        </div>
        {item.info && (
          <p className="muted small">
            {item.info.filename}, {formatBytes(item.info.size)}, {plural(item.info.files.length, 'file')}
            {item.source === 'folder' && `, packaged from the ${item.label} folder${item.builtWith === 'helm' ? ' with helm package' : ''}`}
          </p>
        )}
        {meta?.description && <p className="upload-desc">{meta.description}</p>}

        {item.info?.exists && item.status !== 'done' && (
          <div className="callout callout-warn">
            <Icon name="warning" />
            <div>
              <p>
                {meta?.name} {meta?.version} is already in the repository.
              </p>
              <label className="check">
                <input type="checkbox" checked={item.force} onChange={(e) => onForce(e.target.checked)} />
                Replace the existing version
              </label>
            </div>
          </div>
        )}
        {item.info?.existsError && <p className="note">Could not check whether this version exists: {item.info.existsError}</p>}
        {item.prov && (
          <p className="small">
            <Icon name="shield" size={14} /> Provenance file {item.prov.name}{' '}
            {item.status !== 'done' && (
              <button type="button" className="link-button" onClick={onDropProv}>
                Remove
              </button>
            )}
          </p>
        )}
        {item.error && (
          <p className="error-text" role="alert">
            {item.error}
          </p>
        )}
        {item.status === 'done' && meta && (
          <p>
            <a href={href({ page: 'chart', name: meta.name, version: meta.version })}>
              Open {meta.name} {meta.version}
            </a>
          </p>
        )}
        {item.info?.values?.content && item.status !== 'done' && (
          <details className="upload-details">
            <summary>values.yaml</summary>
            <CodeView content={item.info.values.content} path="values.yaml" maxHeight={320} />
          </details>
        )}
      </div>
      <div className="upload-actions">
        {item.status === 'ready' && (
          <button type="button" className="btn btn-primary" onClick={onUpload} disabled={blocked}>
            <Icon name="upload" /> {item.force && item.info?.exists ? 'Replace' : 'Upload'}
          </button>
        )}
        {item.source === 'folder' && item.blob && item.filename && (
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => saveBlob(item.blob!, item.filename!)}>
            <Icon name="download" /> Save .tgz
          </button>
        )}
        {item.status !== 'uploading' && (
          <button type="button" className="btn btn-quiet btn-sm" onClick={onRemove} aria-label={`Remove ${item.label} from the list`}>
            {item.status === 'done' ? 'Dismiss' : 'Remove'}
          </button>
        )}
      </div>
    </li>
  );
}
