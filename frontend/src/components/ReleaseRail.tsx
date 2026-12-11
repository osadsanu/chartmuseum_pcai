import { Fragment, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ChartVersion } from '../lib/api';
import { formatDateTime, monthLabel, relativeTime } from '../lib/format';
import { KIND_LABEL, releaseKinds } from '../lib/semver';

interface Props {
  versions: ChartVersion[]; // newest first
  selected?: string;
  checked?: Set<string>;
  onToggle?: (version: string) => void;
  /** Versions being compared; the rail between them is drawn in the accent colour. */
  range?: { from: string; to: string };
  linkFor: (version: string) => string;
  extra?: (version: ChartVersion) => ReactNode;
  label: string;
}

export function ReleaseRail({ versions, selected, checked, onToggle, range, linkFor, extra, label }: Props) {
  const [filter, setFilter] = useState('');

  const kinds = useMemo(() => releaseKinds(versions.map((v) => v.version)), [versions]);

  const bounds = useMemo(() => {
    if (!range) return null;
    const a = versions.findIndex((v) => v.version === range.to);
    const b = versions.findIndex((v) => v.version === range.from);
    if (a < 0 || b < 0) return null;
    return { top: Math.min(a, b), bottom: Math.max(a, b) };
  }, [versions, range]);

  const query = filter.trim().toLowerCase();
  const visible = versions
    .map((v, i) => ({ v, i }))
    .filter(
      ({ v }) =>
        !query ||
        v.version.toLowerCase().includes(query) ||
        String(v.appVersion ?? '').toLowerCase().includes(query),
    );

  const onKeyDown = (event: KeyboardEvent<HTMLOListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a.rail-link'));
    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (index < 0) return;
    event.preventDefault();
    links[Math.max(0, Math.min(links.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  let previousMonth = '';
  return (
    <div className="rail">
      {versions.length > 10 && (
        <div className="rail-filter">
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter versions"
            aria-label="Filter versions"
          />
        </div>
      )}
      <ol className="rail-list" aria-label={label} onKeyDown={onKeyDown}>
        {visible.map(({ v, i }) => {
          const month = monthLabel(v.created);
          const showMonth = month && month !== previousMonth;
          previousMonth = month || previousMonth;
          const inRange = bounds && i >= bounds.top && i <= bounds.bottom;
          const markerInRange = bounds && i > bounds.top && i <= bounds.bottom;
          const position = !bounds
            ? ''
            : i === bounds.top && i === bounds.bottom
              ? ''
              : i === bounds.top
                ? 'range-top'
                : i === bounds.bottom
                  ? 'range-bottom'
                  : inRange
                    ? 'range-mid'
                    : '';
          const isSelected = v.version === selected;
          const isChecked = checked?.has(v.version) ?? false;
          const tag =
            range && v.version === range.from ? 'From' : range && v.version === range.to ? 'To' : null;
          return (
            <Fragment key={v.version}>
              {showMonth && !query && (
                <li className={`rail-month ${markerInRange ? 'range-mid' : ''}`} aria-hidden="true">
                  <span>{month}</span>
                </li>
              )}
              <li
                className={[
                  'rail-item',
                  `kind-${kinds[i]}`,
                  isSelected ? 'is-selected' : '',
                  isChecked ? 'is-checked' : '',
                  position,
                  v.deprecated ? 'is-deprecated' : '',
                ].join(' ')}
              >
                <span className="rail-node" title={KIND_LABEL[kinds[i]]} aria-hidden="true" />
                <a className="rail-link" href={linkFor(v.version)} aria-current={isSelected ? 'page' : undefined}>
                  <span className="rail-version">{v.version}</span>
                  {tag && <span className="rail-tag">{tag}</span>}
                  {v.deprecated && <span className="tag tag-warn">Deprecated</span>}
                  <span className="rail-app">{v.appVersion ? `app ${v.appVersion}` : ''}</span>
                  <time className="rail-when" dateTime={v.created} title={formatDateTime(v.created)}>
                    {relativeTime(v.created)}
                  </time>
                  <span className="visually-hidden">{KIND_LABEL[kinds[i]]}</span>
                </a>
                {extra?.(v)}
                {onToggle && (
                  <input
                    type="checkbox"
                    className="rail-check"
                    checked={isChecked}
                    onChange={() => onToggle(v.version)}
                    aria-label={`Select version ${v.version}`}
                  />
                )}
              </li>
            </Fragment>
          );
        })}
        {visible.length === 0 && <li className="rail-none">No version matches “{filter}”.</li>}
      </ol>
    </div>
  );
}
