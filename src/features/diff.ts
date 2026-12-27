import chalk from 'chalk';

/**
 * Minimal line diff used by the `add` preview. A full LCS keeps the output
 * small and readable; files touched by `devboiler add` are configuration or
 * snippet files, so the quadratic table is not a concern. Very large inputs
 * fall back to a plain replacement diff.
 */
export type DiffLineType = 'add' | 'remove' | 'context';

export interface DiffLine {
  type: DiffLineType;
  text: string;
  /** 1-based line number in the original file (remove/context). */
  beforeLine: number | null;
  /** 1-based line number in the updated file (add/context). */
  afterLine: number | null;
}

const MAX_DIFF_LINES = 4000;

function toLines(text: string): string[] {
  if (text === '') {
    return [];
  }
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

/**
 * Compute a line-level diff between two file contents.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const beforeLines = toLines(before);
  const afterLines = toLines(after);

  if (
    beforeLines.length > MAX_DIFF_LINES ||
    afterLines.length > MAX_DIFF_LINES
  ) {
    return [
      ...beforeLines.map((text, index) => ({
        type: 'remove' as const,
        text,
        beforeLine: index + 1,
        afterLine: null,
      })),
      ...afterLines.map((text, index) => ({
        type: 'add' as const,
        text,
        beforeLine: null,
        afterLine: index + 1,
      })),
    ];
  }

  // lcs[i][j] = length of the longest common subsequence of
  // beforeLines[i:] and afterLines[j:]
  const lcs: number[][] = Array.from(
    { length: beforeLines.length + 1 },
    () => new Array<number>(afterLines.length + 1).fill(0)
  );

  for (let i = beforeLines.length - 1; i >= 0; i--) {
    const row = lcs[i];
    const nextRow = lcs[i + 1];
    if (!row || !nextRow) {
      continue;
    }
    for (let j = afterLines.length - 1; j >= 0; j--) {
      row[j] =
        beforeLines[i] === afterLines[j]
          ? (nextRow[j + 1] ?? 0) + 1
          : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let beforeLine = 1;
  let afterLine = 1;

  while (i < beforeLines.length && j < afterLines.length) {
    const beforeText = beforeLines[i] ?? '';
    const afterText = afterLines[j] ?? '';
    if (beforeText === afterText) {
      result.push({
        type: 'context',
        text: beforeText,
        beforeLine,
        afterLine,
      });
      i++;
      j++;
      beforeLine++;
      afterLine++;
    } else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) {
      result.push({
        type: 'remove',
        text: beforeText,
        beforeLine,
        afterLine: null,
      });
      i++;
      beforeLine++;
    } else {
      result.push({
        type: 'add',
        text: afterText,
        beforeLine: null,
        afterLine,
      });
      j++;
      afterLine++;
    }
  }

  while (i < beforeLines.length) {
    result.push({
      type: 'remove',
      text: beforeLines[i] ?? '',
      beforeLine,
      afterLine: null,
    });
    i++;
    beforeLine++;
  }
  while (j < afterLines.length) {
    result.push({
      type: 'add',
      text: afterLines[j] ?? '',
      beforeLine: null,
      afterLine,
    });
    j++;
    afterLine++;
  }

  return result;
}

interface Hunk {
  start: number;
  end: number;
}

/**
 * Group diff lines into unified-diff hunks (3 lines of context by default).
 */
function buildHunks(lines: DiffLine[], context: number): Hunk[] {
  const changeIndexes = lines
    .map((line, index) => (line.type === 'context' ? -1 : index))
    .filter((index) => index >= 0);
  const firstChange = changeIndexes[0];
  if (firstChange === undefined) {
    return [];
  }

  const hunks: Hunk[] = [];
  let start = Math.max(0, firstChange - context);
  let end = Math.min(lines.length - 1, firstChange + context);

  for (const index of changeIndexes.slice(1)) {
    if (index - context <= end + 1) {
      end = Math.min(lines.length - 1, index + context);
    } else {
      hunks.push({ start, end });
      start = Math.max(0, index - context);
      end = Math.min(lines.length - 1, index + context);
    }
  }
  hunks.push({ start, end });
  return hunks;
}

function formatRange(startLine: number | null, count: number): string {
  if (count === 0) {
    return `${(startLine ?? 1) - 1},0`;
  }
  return count === 1 ? `${startLine ?? 1}` : `${startLine ?? 1},${count}`;
}

/**
 * Render a colored unified diff. Returns an empty string when the contents
 * are identical.
 */
export function renderUnifiedDiff(
  filePath: string,
  before: string,
  after: string,
  context = 3
): string {
  const lines = diffLines(before, after);
  const hunks = buildHunks(lines, context);
  if (hunks.length === 0) {
    return '';
  }

  const output: string[] = [
    chalk.bold(`--- a/${filePath}`),
    chalk.bold(`+++ b/${filePath}`),
  ];

  for (const hunk of hunks) {
    const slice = lines.slice(hunk.start, hunk.end + 1);
    const beforeCount = slice.filter((line) => line.type !== 'add').length;
    const afterCount = slice.filter((line) => line.type !== 'remove').length;
    const firstBefore =
      slice.find((line) => line.beforeLine !== null)?.beforeLine ?? null;
    const firstAfter =
      slice.find((line) => line.afterLine !== null)?.afterLine ?? null;

    output.push(
      chalk.cyan(
        `@@ -${formatRange(firstBefore, beforeCount)} +${formatRange(
          firstAfter,
          afterCount
        )} @@`
      )
    );

    for (const line of slice) {
      if (line.type === 'add') {
        output.push(chalk.green(`+${line.text}`));
      } else if (line.type === 'remove') {
        output.push(chalk.red(`-${line.text}`));
      } else {
        output.push(chalk.dim(` ${line.text}`));
      }
    }
  }

  return output.join('\n');
}
