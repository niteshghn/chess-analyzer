import { api } from '../api';
import { applyBoardTheme, DEFAULT_THEME } from '../boardThemes';

export interface Settings {
  username: string;
  depth: number;
  fastDepth: number;
  engines: number;
  threadsPerEngine: number;
  coachProvider: 'rule' | 'claude' | 'codex' | 'anthropic' | 'openai' | 'gemini' | 'ollama';
  coachModel: string;
  apiKey: string;
  ollamaUrl: string;
  sound: boolean;
  puzzleRating: number;
}

export const app = $state({
  settings: null as Settings | null,
  stockfish: null as string | null,
  due: 0,
  showSettings: false,
  boardTheme: applyBoardTheme(localStorage.getItem('boardTheme') ?? DEFAULT_THEME),
  route: { path: '/games', query: {} as Record<string, string> },
});

export const PROVIDER_LABEL: Record<Settings['coachProvider'], string> = {
  rule: 'Rule coach',
  claude: 'Claude Code',
  codex: 'Codex',
  anthropic: 'Claude API',
  openai: 'OpenAI',
  gemini: 'Gemini',
  ollama: 'Ollama',
};

export async function loadSettings() {
  const [s, h] = await Promise.all([api.get<Settings>('/settings'), api.get('/health')]);
  app.settings = s;
  app.stockfish = h.stockfish;
}

export async function saveSettings(patch: Partial<Settings>) {
  app.settings = await api.put<Settings>('/settings', patch);
}

export async function refreshDue() {
  app.due = (await api.get('/drills?status=due')).stats.due;
}

function parseHash() {
  const [path, q] = (location.hash.slice(1) || '/games').split('?');
  app.route = { path, query: Object.fromEntries(new URLSearchParams(q ?? '')) };
}
window.addEventListener('hashchange', parseHash);
parseHash();

export const go = (hash: string) => {
  location.hash = hash;
};

export const setBoardTheme = (id: string) => {
  app.boardTheme = applyBoardTheme(id);
};
