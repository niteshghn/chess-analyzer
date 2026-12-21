<div align="center">

# ♞ Chess Analyzer

**Review your chess games with Stockfish, then train on your own mistakes. Runs on your machine.**

[![CI](https://github.com/niteshghn/chess-analyzer/actions/workflows/ci.yml/badge.svg)](https://github.com/niteshghn/chess-analyzer/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
![Bun](https://img.shields.io/badge/Bun-1.3-f9f1e1?logo=bun&logoColor=black)
![Svelte](https://img.shields.io/badge/Svelte-5-ff3e00?logo=svelte&logoColor=white)
![Stockfish](https://img.shields.io/badge/engine-Stockfish-2e7d32)

[![Demo: reviewing a game, drilling a mistake and asking the coach](docs/demo.gif)](docs/demo.mp4)

**[Try it in your browser](https://niteshghn.github.io/chess-analyzer/)** · [Watch the demo in full quality (MP4)](docs/demo.mp4)

</div>

## Features

- **Game Review.** Accuracy, game rating, phase grades and an evaluation graph. Every move is classified from Brilliant to Blunder, with arrows for the best move and for the refutation.
- **Best move on the board.** Press Best to take a move back and see the engine's choice played instead, then Resume the game.
- **What-if board.** Drag any piece during a review to explore a variation with live engine lines.
- **Learn from Mistakes.** Your mistakes, misses and blunders become drills with three levels of hints. They come back after 1, 4 and 12 days until you master them.
- **Puzzles.** 125,000 free puzzles, starting from your Chess.com puzzle rating. Your rating moves with every result, and the puzzles follow it.
- **Insights.** Accuracy trend, tactical blind spots, opening leaks, time trouble and blunder timing.
- **Coach Chat.** Ask about one game or all of them. Answers are based on your Stockfish results and stream in over Server-Sent Events.
- **Your choice of coach.** Built-in rules (no AI, the default), Claude Code, Codex, Claude API, OpenAI, Gemini or Ollama.
- **Eight board skins.** Switch with one click.

| Game Review                                                                             | Move by move                                                                            |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| ![Review summary with accuracy and move classes](docs/screenshots/review-summary.png)   | ![A blunder with the best move and refutation arrows](docs/screenshots/review-move.png) |
| **Learn from Mistakes**                                                                 | **Coach Chat**                                                                          |
| ![A drill with the piece to move highlighted](docs/screenshots/learn-from-mistakes.png) | ![The coach explaining the turning point of a game](docs/screenshots/coach-chat.png)    |
| **Insights**                                                                            | **Games**                                                                               |
| ![Accuracy trend and tactical blind spots](docs/screenshots/insights.png)               | ![Imported games with accuracy and key moves](docs/screenshots/games.png)               |

## Try it online

**<https://niteshghn.github.io/chess-analyzer/>** runs entirely in your browser, with nothing to install. Enter your Chess.com username and start. Compared with the local version:

- It uses the smaller Stockfish 19 Lite engine.
- It has the built-in rule coach only. AI coaches and Coach Chat need the local version.
- Your games are saved in that browser, on that device. Clearing the site's data deletes them, and Safari may delete them after about a week without a visit.
- You can import by username or PGN, but not by game URL, because Chess.com blocks that lookup from other websites.
- It can see your best Chess.com puzzle rating but not the current one, so check the number before you start the puzzles.
- It works in one tab at a time.

It works on phones and tablets too.

## Quick start

You need [Bun](https://bun.sh) 1.3 or later and [Stockfish](https://stockfishchess.org/download/).

```sh
brew install stockfish        # or set STOCKFISH_PATH=/path/to/stockfish
git clone https://github.com/niteshghn/chess-analyzer.git
cd chess-analyzer
bun install
bun run start                 # http://127.0.0.1:3001
```

1. In **Games**, enter a Chess.com username and click **Sync Games**. You can also paste or upload a PGN, or paste a game URL.
2. Select some games and click **Analyze**.
3. Open a **Review**, then practise what it finds in **Learn from Mistakes**.

### Review shortcuts

| Key     | Action                  |
| ------- | ----------------------- |
| `←` `→` | Previous / next move    |
| `↑` `↓` | Start / end of the game |
| `Space` | Autoplay                |
| `F`     | Flip the board          |
| `B`     | Play the best move      |
| `E`     | Explain the move        |
| `Esc`   | Leave a variation       |

## Configuration

Engine depth, engine count, sound and the coach are in Settings (the gear icon). Claude Code and Codex use the CLI you have installed and signed in to.

| Variable         | Default                    | Purpose                                          |
| ---------------- | -------------------------- | ------------------------------------------------ |
| `STOCKFISH_PATH` | `stockfish` on your `PATH` | Engine binary                                    |
| `PORT`           | `3001`                     | Server port                                      |
| `DB_PATH`        | `data/chess-analyzer.db`   | SQLite database. Delete the file to start fresh. |

### Server or browser mode

`VITE_BACKEND` decides at build time where the backend runs. Both modes share the same API code.

| `VITE_BACKEND`     | Result                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `server` (default) | The page talks to the Bun server, with native Stockfish, SQLite and AI coaches                |
| `browser`          | A static site in `apps/web/dist-browser`, with no server, for GitHub Pages or any static host |

```sh
bun run build:browser                            # same as VITE_BACKEND=browser bun run build
VITE_BACKEND=browser bun run --filter @ca/web dev # develop in browser mode
```

### Privacy

In the local version, the server listens only on `127.0.0.1`, and your games, results and any API key you enter stay in the local SQLite file. Two things use the network:

- Syncing games and showing your ratings send the username you enter to Chess.com.
- An AI coach sends the relevant game data to the provider you pick. The built-in rule coach sends nothing.

The hosted site can count visits with [GoatCounter](https://www.goatcounter.com), which uses no cookies. It receives the section you open (such as `/review`), the site that linked you here, your screen size, and the IP address and browser details that come with any web request, which GoatCounter uses for country and browser totals. It never receives your username or games. The local version counts nothing.

To count visits on your own copy, set the repository variable `GOATCOUNTER_CODE` to your GoatCounter site code, or build with `VITE_GOATCOUNTER=<code>`.

## Architecture

```mermaid
flowchart LR
  UI["Web app<br/>Svelte 5 + chessground"] -- "REST, SSE chat" --> API["Server<br/>Bun + Hono"]
  API -- "WebSocket: progress, live lines" --> UI
  API --> Core["Core<br/>classification, accuracy,<br/>motifs, scheduling"]
  API --> SF["Stockfish pool<br/>(UCI)"]
  API --> DB[("SQLite")]
  API --> Coach["Coach<br/>rules, CLI or API"]
  API --> CC["Chess.com<br/>public API"]
```

| Path                   | Contents                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `packages/core`        | Move classification, accuracy, motifs, drill scheduling and PGN parsing, in pure TypeScript |
| `apps/server`          | HTTP API, database, Stockfish pool, batch analysis and coach providers                      |
| `apps/web`             | Single-page app                                                                             |
| `apps/web/src/browser` | Browser replacements for the database, Stockfish and server process                         |
| `scripts`              | Demo recorder, end-to-end check and puzzle builder                                          |

## Development

```sh
bun run dev         # server on 3001, Vite with hot reload on 5173
bun run test
bun run typecheck
bun run lint
bun run test:e2e    # against a running app; use an empty DB_PATH
```

<details>
<summary>Rebuilding the puzzles</summary>

This downloads about 300 MB and rewrites `apps/web/public/puzzles`. It needs `zstd`.

```sh
curl -s https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | bun scripts/build-puzzles.ts
```

</details>

<details>
<summary>Re-recording the demo</summary>

The recorder solves a drill, which changes its schedule, so run it against a copy of your database. Whatever games are in that copy will appear in the video. It needs `ffmpeg`, `sqlite3` and a signed-in `claude` CLI.

```sh
bunx playwright install chromium
bun run build
sqlite3 data/chess-analyzer.db ".backup /tmp/demo.db"
DB_PATH=/tmp/demo.db PORT=3002 NODE_ENV=production bun apps/server/index.ts &
APP_URL=http://127.0.0.1:3002 bun run demo:record
```

</details>

## Known limits

- Pawns always promote to a queen on the board. Puzzles that need another piece are left out.
- Chess.com and Lichess rate puzzles separately, so the first few may feel too easy or too hard until your rating settles.
- Puzzles you solved on Chess.com cannot be imported one by one. Chess.com shares only the totals.
- Chat history is lost when you reload the page.
- Chat streams word by word with Claude Code only. Other providers send the whole answer at once.
- Chat with Codex and the API providers has not been tested against the live services yet.

## License and credits

Licensed under [GPL-3.0-or-later](LICENSE), the same license as [chessground](https://github.com/lichess-org/chessground) and [chessops](https://github.com/niklasf/chessops), which this project builds on. Opening names come from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0), and puzzles from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0). Analysis is by [Stockfish](https://stockfishchess.org), which you install separately.

The demo uses public games from Chess.com. This project is not affiliated with or endorsed by Chess.com or any player shown.
