import { useState } from 'react';
import { formatBytes } from '../lib/format';
import { saveBlob, useAsync } from '../lib/hooks';
import { useEndpoints } from '../lib/state';
import { CodeView } from './CodeView';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import { CopyButton, ErrorPanel, Loading } from './ui';

interface Props {
  name: string;
  version: string;
  path: string;
  /** Render Markdown files instead of showing their source. */
  rendered?: boolean;
  maxHeight?: string;
  missing?: string;
}

export function FileViewer({ name, version, path, rendered = false, maxHeight, missing }: Props) {
  const { api } = useEndpoints();
  const file = useAsync(() => api!.file(name, version, path), [api, name, version, path]);
  const [raw, setRaw] = useState(false);
  const isMarkdown = path.toLowerCase().endsWith('.md');

  if (file.error) {
    if (missing && (file.error as { status?: number }).status === 404) return <p className="muted pad">{missing}</p>;
    return <ErrorPanel error={file.error} onRetry={file.reload} />;
  }
  if (!file.data) return <Loading>Reading {path}…</Loading>;
  const data = file.data;
  const filename = path.split('/').pop() ?? path;

  return (
    <div className="file-viewer">
      <div className="file-bar">
        <span className="file-path" title={path}>
          {path}
        </span>
        <span className="muted">{formatBytes(data.size)}</span>
        <span className="file-bar-actions">
          {isMarkdown && rendered && !data.binary && (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setRaw((r) => !r)}>
              {raw ? 'Show formatted' : 'Show source'}
            </button>
          )}
          {data.content !== null && <CopyButton text={data.content} />}
          {data.content !== null && !data.truncated && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => saveBlob(new Blob([data.content ?? ''], { type: 'text/plain' }), filename)}
            >
              <Icon name="download" />
              <span>Save</span>
            </button>
          )}
        </span>
      </div>
      {data.binary ? (
        <p className="muted pad">
          {filename.endsWith('.tgz')
            ? 'This is a packaged sub-chart (a dependency bundled with the chart). Download the package to inspect it.'
            : 'This is a binary file, so it is not shown here.'}
        </p>
      ) : isMarkdown && rendered && !raw ? (
        <div className="markdown-wrap">
          <Markdown source={data.content ?? ''} />
        </div>
      ) : (
        <CodeView content={data.content ?? ''} path={path} maxHeight={maxHeight} />
      )}
      {data.truncated && <p className="note">Only the first 2 MB of this file are shown.</p>}
    </div>
  );
}
