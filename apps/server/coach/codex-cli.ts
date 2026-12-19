import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Local Codex CLI (`codex exec`), read-only sandbox; the final message is written to a temp file. */
export async function codexCli(prompt: string, model?: string): Promise<string> {
  const outFile = join(tmpdir(), `codex-coach-${crypto.randomUUID()}.txt`);
  const args = ['codex', 'exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-o', outFile];
  if (model) args.push('-m', model);
  args.push(prompt);
  const proc = Bun.spawn(args, { cwd: tmpdir(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => proc.kill(), 240_000);
  const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  clearTimeout(timer);
  const file = Bun.file(outFile);
  if (code !== 0 || !(await file.exists())) throw new Error(`codex exited ${code}: ${err.slice(-400)}`);
  const text = (await file.text()).trim();
  await file.delete();
  return text;
}
