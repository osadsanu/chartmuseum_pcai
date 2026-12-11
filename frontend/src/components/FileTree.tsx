import { useMemo, useState, type JSX } from 'react';
import type { FileEntry } from '../lib/api';
import { formatBytes } from '../lib/format';
import { Icon } from './Icon';

interface Folder {
  name: string;
  path: string;
  folders: Map<string, Folder>;
  files: FileEntry[];
}

function buildTree(files: FileEntry[]): Folder {
  const root: Folder = { name: '', path: '', folders: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const path = node.path ? `${node.path}/${part}` : part;
      let child = node.folders.get(part);
      if (!child) {
        child = { name: part, path, folders: new Map(), files: [] };
        node.folders.set(part, child);
      }
      node = child;
    }
    node.files.push(file);
  }
  return root;
}

interface Props {
  files: FileEntry[];
  selected?: string;
  onSelect: (path: string) => void;
}

export function FileTree({ files, selected, onSelect }: Props) {
  const tree = useMemo(() => buildTree(files), [files]);
  // Sub-charts (charts/) start folded; everything else open.
  const [closed, setClosed] = useState<Set<string>>(() => new Set(['charts']));
  const toggle = (path: string) =>
    setClosed((set) => {
      const next = new Set(set);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderItems = (folder: Folder, depth: number): JSX.Element[] => {
    const folders = [...folder.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
    const fileItems = folder.files.map((file) => (
      <li key={file.path}>
        <button
          type="button"
          className={`tree-row ${file.path === selected ? 'is-selected' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => onSelect(file.path)}
          aria-current={file.path === selected ? 'true' : undefined}
        >
          <Icon name="file" />
          <span className="tree-name">{file.path.split('/').pop()}</span>
          <span className="tree-size">{formatBytes(file.size)}</span>
        </button>
      </li>
    ));
    const folderItems = folders.map((child) => {
      const open = !closed.has(child.path);
      return (
        <li key={child.path}>
          <button
            type="button"
            className="tree-row tree-folder"
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => toggle(child.path)}
            aria-expanded={open}
          >
            <Icon name={open ? 'folderOpen' : 'folder'} />
            <span className="tree-name">{child.name}</span>
          </button>
          {open && <ul>{renderItems(child, depth + 1)}</ul>}
        </li>
      );
    });
    // At the top level the chart's own files (Chart.yaml, values.yaml…) come first.
    return depth === 0 ? [...fileItems, ...folderItems] : [...folderItems, ...fileItems];
  };

  return (
    <nav aria-label="Files in this package">
      <ul className="tree">{renderItems(tree, 0)}</ul>
    </nav>
  );
}
