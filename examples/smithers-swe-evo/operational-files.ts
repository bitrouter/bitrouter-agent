import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SMITHERS_EXCLUDE = '.smithers/';

/** Keep Smithers' runtime traces out of the benchmark candidate patch. */
export function excludeSmithersRuntimeFromGit(workdir: string): void {
  const infoDirectory = path.join(workdir, '.git', 'info');
  const excludePath = path.join(infoDirectory, 'exclude');
  mkdirSync(infoDirectory, { recursive: true });
  let contents = '';
  try {
    contents = readFileSync(excludePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (contents.split(/\r?\n/).includes(SMITHERS_EXCLUDE)) return;
  const separator = contents.length > 0 && !contents.endsWith('\n') ? '\n' : '';
  writeFileSync(excludePath, `${contents}${separator}${SMITHERS_EXCLUDE}\n`);
}
