import { useState } from 'react';

// Muted sea-chart tones for charts without an icon (or whose icon cannot load, e.g. air-gapped).
const TONES = ['#2F6A8A', '#3E7F6E', '#7A5C99', '#8A6A2F', '#5A6F7E', '#9A4A62', '#3F5FA0', '#5E7F3A'];

function tone(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length];
}

function initials(name: string): string {
  const parts = name.split(/[-_.\s]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function usableIcon(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  if (/^data:image\/(png|jpe?g|gif|svg\+xml|webp);/i.test(url)) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

export function ChartIcon({ name, icon, size = 36 }: { name: string; icon?: unknown; size?: number }) {
  const src = usableIcon(icon);
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  if (src && !failed) {
    return (
      <span className="chart-icon chart-icon-img" style={style}>
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span
      className="chart-icon chart-icon-mono"
      style={{ ...style, background: tone(name), fontSize: Math.round(size * 0.38) }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}
