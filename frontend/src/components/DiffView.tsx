import { diffWordsWithSpace, structuredPatch } from 'diff';
import { useMemo, type ReactNode } from 'react';

type Sign = '+' | '-' | ' ';

interface Line {
  sign: Sign;
  text: string;
  oldNo?: number;
  newNo?: number;
  /** Word-level parts when this line is paired with a changed line on the other side. */
  parts?: { value: string; changed: boolean }[];
}

type Block = { header: string; lines: Line[] };

function similar(a: string, b: string): boolean {
  const longest = Math.max(a.length, b.length);
  if (!longest) return true;
  let same = 0;
  for (const part of diffWordsWithSpace(a, b)) if (!part.added && !part.removed) same += part.value.length;
  return same / longest >= 0.4;
}

function wordParts(oldText: string, newText: string) {
  const parts = diffWordsWithSpace(oldText, newText);
  return {
    old: parts.filter((p) => !p.added).map((p) => ({ value: p.value, changed: !!p.removed })),
    new: parts.filter((p) => !p.removed).map((p) => ({ value: p.value, changed: !!p.added })),
  };
}

function buildBlocks(oldText: string, newText: string, context: number): Block[] {
  const patch = structuredPatch('a', 'b', oldText, newText, '', '', { context });
  return patch.hunks.map((hunk) => {
    let oldNo = hunk.oldStart;
    let newNo = hunk.newStart;
    const lines: Line[] = [];
    for (const raw of hunk.lines) {
      const sign = raw[0] as Sign | '\\';
      if (sign === '\\') continue; // "\ No newline at end of file"
      const text = raw.slice(1);
      if (sign === '-') lines.push({ sign, text, oldNo: oldNo++ });
      else if (sign === '+') lines.push({ sign, text, newNo: newNo++ });
      else lines.push({ sign: ' ', text, oldNo: oldNo++, newNo: newNo++ });
    }
    // Pair runs of removed lines with the added lines that follow, for word highlighting.
    for (let i = 0; i < lines.length; ) {
      if (lines[i].sign !== '-') {
        i++;
        continue;
      }
      let j = i;
      while (j < lines.length && lines[j].sign === '-') j++;
      let k = j;
      while (k < lines.length && lines[k].sign === '+') k++;
      const pairs = Math.min(j - i, k - j);
      for (let p = 0; p < pairs; p++) {
        const removed = lines[i + p];
        const added = lines[j + p];
        if (removed.text.length + added.text.length < 2000 && similar(removed.text, added.text)) {
          const parts = wordParts(removed.text, added.text);
          removed.parts = parts.old;
          added.parts = parts.new;
        }
      }
      i = k;
    }
    return {
      header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      lines,
    };
  });
}

function Text({ line }: { line?: Line }): ReactNode {
  if (!line) return null;
  if (!line.parts) return line.text || ' ';
  return line.parts.map((part, i) =>
    part.changed ? (
      <mark key={i} className={line.sign === '-' ? 'word-del' : 'word-add'}>
        {part.value}
      </mark>
    ) : (
      <span key={i}>{part.value}</span>
    ),
  );
}

const ROW_CLASS: Record<Sign, string> = { '+': 'd-add', '-': 'd-del', ' ': 'd-ctx' };

interface Props {
  oldText: string;
  newText: string;
  mode: 'unified' | 'split';
  fullFile: boolean;
}

export function DiffView({ oldText, newText, mode, fullFile }: Props) {
  const blocks = useMemo(
    () => buildBlocks(oldText, newText, fullFile ? 1_000_000 : 3),
    [oldText, newText, fullFile],
  );

  if (blocks.length === 0) return <p className="muted pad">The contents are identical.</p>;

  if (mode === 'unified') {
    return (
      <table className="diff diff-unified">
        <colgroup>
          <col className="c-no" />
          <col className="c-no" />
          <col className="c-sign" />
          <col />
        </colgroup>
        <tbody>
          {blocks.map((block, b) => [
            <tr key={`h${b}`} className="d-hunk">
              <td colSpan={4}>{block.header}</td>
            </tr>,
            ...block.lines.map((line, i) => (
              <tr key={`${b}-${i}`} className={ROW_CLASS[line.sign]}>
                <td className="d-no">{line.oldNo ?? ''}</td>
                <td className="d-no">{line.newNo ?? ''}</td>
                <td className="d-sign" aria-label={line.sign === '+' ? 'added' : line.sign === '-' ? 'removed' : undefined}>
                  {line.sign === ' ' ? '' : line.sign}
                </td>
                <td className="d-text">
                  <Text line={line} />
                </td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
    );
  }

  return (
    <table className="diff diff-split">
      <colgroup>
        <col className="c-no" />
        <col />
        <col className="c-no" />
        <col />
      </colgroup>
      <tbody>
        {blocks.map((block, b) => {
          const rows: { left?: Line; right?: Line }[] = [];
          const lines = block.lines;
          for (let i = 0; i < lines.length; ) {
            if (lines[i].sign === ' ') {
              rows.push({ left: lines[i], right: lines[i] });
              i++;
              continue;
            }
            const removed: Line[] = [];
            const added: Line[] = [];
            while (i < lines.length && lines[i].sign === '-') removed.push(lines[i++]);
            while (i < lines.length && lines[i].sign === '+') added.push(lines[i++]);
            for (let r = 0; r < Math.max(removed.length, added.length); r++) {
              rows.push({ left: removed[r], right: added[r] });
            }
          }
          return [
            <tr key={`h${b}`} className="d-hunk">
              <td colSpan={4}>{block.header}</td>
            </tr>,
            ...rows.map((row, i) => (
              <tr key={`${b}-${i}`}>
                <td className={`d-no ${row.left ? ROW_CLASS[row.left.sign] : 'd-empty'}`}>{row.left?.oldNo ?? ''}</td>
                <td className={`d-text ${row.left ? ROW_CLASS[row.left.sign] : 'd-empty'}`}>
                  <Text line={row.left} />
                </td>
                <td className={`d-no ${row.right ? ROW_CLASS[row.right.sign] : 'd-empty'}`}>{row.right?.newNo ?? ''}</td>
                <td className={`d-text ${row.right ? ROW_CLASS[row.right.sign] : 'd-empty'}`}>
                  <Text line={row.right} />
                </td>
              </tr>
            )),
          ];
        })}
      </tbody>
    </table>
  );
}

/** Lines added and removed, for the file list. */
export function countChanges(oldText: string, newText: string): { added: number; removed: number } {
  const patch = structuredPatch('a', 'b', oldText, newText, '', '', { context: 0 });
  let added = 0;
  let removed = 0;
  for (const hunk of patch.hunks) {
    for (const line of hunk.lines) {
      if (line[0] === '+') added++;
      else if (line[0] === '-') removed++;
    }
  }
  return { added, removed };
}
