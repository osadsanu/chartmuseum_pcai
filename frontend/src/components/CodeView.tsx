import { useMemo } from 'react';
import { highlight, languageFor } from '../lib/highlight';

interface Props {
  content: string;
  path?: string;
  language?: string;
  maxHeight?: number | string;
  className?: string;
}

export function CodeView({ content, path = '', language, maxHeight, className }: Props) {
  const lang = language ?? languageFor(path);
  const html = useMemo(() => highlight(content, lang), [content, lang]);
  const lineCount = useMemo(() => {
    const n = content.split('\n').length;
    return content.endsWith('\n') ? n - 1 : n;
  }, [content]);
  const numbers = useMemo(
    () => Array.from({ length: Math.max(lineCount, 1) }, (_, i) => i + 1).join('\n'),
    [lineCount],
  );
  return (
    <div className={`code ${className ?? ''}`} style={maxHeight ? { maxHeight } : undefined}>
      <pre className="code-gutter" aria-hidden="true">
        {numbers}
      </pre>
      <pre className="code-body">
        <code className={`hljs language-${lang}`} dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}
