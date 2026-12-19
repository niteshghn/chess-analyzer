import Anthropic from '@anthropic-ai/sdk';

export type ApiProvider = 'anthropic' | 'openai' | 'gemini' | 'ollama';

export interface ApiConfig {
  provider: ApiProvider;
  model?: string;
  apiKey?: string;
  ollamaUrl?: string;
}

const SYSTEM =
  'You are a friendly chess coach. Use only the engine-verified facts you are given; never invent moves or evaluations. Be concise.';

async function anthropic(prompt: string, c: ApiConfig): Promise<string> {
  // zero-arg client resolves ANTHROPIC_API_KEY / `ant auth login` when no key is stored
  const client = c.apiKey ? new Anthropic({ apiKey: c.apiKey }) : new Anthropic();
  const res = await client.beta.messages.create({
    model: c.model || 'claude-opus-5-5',
    max_tokens: 16000,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content: prompt }],
  });
  if (res.stop_reason === 'refusal') throw new Error('The model declined this request.');
  return res.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json() as Promise<any>;
}

export async function apiLlm(prompt: string, c: ApiConfig): Promise<string> {
  switch (c.provider) {
    case 'anthropic':
      return anthropic(prompt, c);
    case 'openai': {
      const j = await postJson(
        'https://api.openai.com/v1/chat/completions',
        {
          model: c.model || 'gpt-5-mini',
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: prompt },
          ],
        },
        { authorization: `Bearer ${c.apiKey || process.env.OPENAI_API_KEY}` },
      );
      return j.choices[0].message.content.trim();
    }
    case 'gemini': {
      const model = c.model || 'gemini-2.5-flash';
      const j = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ parts: [{ text: prompt }] }] },
        { 'x-goog-api-key': c.apiKey || process.env.GEMINI_API_KEY || '' },
      );
      return j.candidates[0].content.parts
        .map((p: { text: string }) => p.text)
        .join('')
        .trim();
    }
    case 'ollama': {
      const j = await postJson(`${c.ollamaUrl || 'http://localhost:11434'}/api/chat`, {
        model: c.model || 'llama3.1',
        stream: false,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: prompt },
        ],
      });
      return j.message.content.trim();
    }
  }
  throw new Error(`Unknown coach provider: ${c.provider}`);
}
