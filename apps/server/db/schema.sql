PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  url TEXT,
  pgn TEXT NOT NULL,
  end_time INTEGER NOT NULL,
  time_control TEXT,
  time_class TEXT,
  rated INTEGER NOT NULL DEFAULT 1,
  white_name TEXT, white_rating INTEGER, white_result TEXT,
  black_name TEXT, black_rating INTEGER, black_result TEXT,
  user_color TEXT,
  eco TEXT,
  opening_name TEXT,
  analysis_status TEXT NOT NULL DEFAULT 'none',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS games_end_time ON games(end_time DESC);
CREATE UNIQUE INDEX IF NOT EXISTS games_url ON games(url) WHERE url IS NOT NULL;

CREATE TABLE IF NOT EXISTS analyses (
  game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  engine_id TEXT NOT NULL,
  depth INTEGER NOT NULL,
  analyzed_at INTEGER NOT NULL,
  white_accuracy REAL, black_accuracy REAL,
  white_est_rating INTEGER, black_est_rating INTEGER,
  json TEXT NOT NULL
);

-- Flattened plies for fast cross-game pattern queries.
CREATE TABLE IF NOT EXISTS plies (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  color TEXT NOT NULL,
  is_user INTEGER NOT NULL,
  san TEXT NOT NULL,
  classification TEXT NOT NULL,
  delta_w REAL NOT NULL,
  accuracy REAL NOT NULL,
  phase TEXT NOT NULL,
  clock_sec REAL,
  time_spent_sec REAL,
  motifs TEXT NOT NULL DEFAULT '',
  fen_before TEXT NOT NULL,
  PRIMARY KEY (game_id, ply)
);
CREATE INDEX IF NOT EXISTS plies_user_class ON plies(is_user, classification);

CREATE TABLE IF NOT EXISTS drills (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  fen_key TEXT NOT NULL UNIQUE,
  classification TEXT NOT NULL,
  json TEXT NOT NULL,
  ease_factor REAL NOT NULL,
  interval_days INTEGER NOT NULL,
  repetitions INTEGER NOT NULL,
  next_review_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_result TEXT
);
CREATE INDEX IF NOT EXISTS drills_due ON drills(next_review_at);

CREATE TABLE IF NOT EXISTS puzzle_attempts (
  id INTEGER PRIMARY KEY,
  puzzle_id TEXT NOT NULL,
  puzzle_rating INTEGER NOT NULL,
  solved INTEGER NOT NULL,
  rating_after INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS coach_cache (
  key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
