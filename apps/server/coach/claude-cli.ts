import { tmpdir } from 'node:os';

// No tools, no MCP servers, no saved session, and --safe-mode so the user's own CLAUDE.md, hooks and plugins stay out of coach answers.
const baseArgs = (prompt: string, model?: string) => [
  'claude',
  '-p',
  prompt,
  '--tools',
  '',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--safe-mode',
  ...(model ? ['--model', model] : []),
];

/** Local Claude Code CLI (`claude -p`): a plain text completion. */
export async function claudeCli(prompt: string, model?: string): Promise<string> {
  const proc = Bun.spawn([...baseArgs(prompt, model), '--output-format', 'text'], {
    cwd: tmpdir(),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const timer = setTimeout(() => proc.kill(), 180_000);
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  if (code !== 0) throw new Error(`claude exited ${code}: ${(err || out).slice(0, 400)}`);
  return out.trim();
}

/** Same CLI, streaming text deltas as they arrive (stream-json with partial messages). */
export async function claudeCliStream(
  prompt: string,
  model: string | undefined,
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const proc = Bun.spawn(
    [...baseArgs(prompt, model), '--output-format', 'stream-json', '--include-partial-messages', '--verbose'],
    { cwd: tmpdir(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
  );
  const kill = () => proc.kill();
  signal.addEventListener('abort', kill);
  const timer = setTimeout(kill, 300_000);
  const errText = new Response(proc.stderr).text();
  let buf = '';
  let resultError = '';
  for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    let nl = buf.indexOf('\n');
    while (nl >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
      if (!line.trim()) continue;
      const ev = JSON.parse(line);
      if (ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') onDelta(ev.event.delta.text);
      if (ev.type === 'result' && ev.is_error) resultError = String(ev.result ?? 'claude error');
    }
  }
  const code = await proc.exited;
  clearTimeout(timer);
  signal.removeEventListener('abort', kill);
  if (signal.aborted) return;
  if (code !== 0 || resultError)
    throw new Error(`claude exited ${code}: ${(resultError || (await errText)).slice(0, 400)}`);
}
