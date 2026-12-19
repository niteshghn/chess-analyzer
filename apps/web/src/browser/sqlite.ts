import type { Database as SqlJs, SqlValue } from 'sql.js';

type Row = Record<string, SqlValue>;

/** The part of the `bun:sqlite` Database API that apps/server uses, on top of sql.js. */
export class BrowserDatabase {
  private inTransaction = false;

  constructor(
    private sql: SqlJs,
    private onWrite: () => void = () => {},
  ) {}

  exec(script: string) {
    this.sql.exec(script);
  }

  query<T = Row, _Args = unknown>(text: string) {
    const all = (...args: SqlValue[]): T[] => {
      const stmt = this.sql.prepare(text);
      try {
        stmt.bind(args);
        const rows: T[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject() as T);
        return rows;
      } finally {
        stmt.free();
      }
    };
    return {
      all,
      get: (...args: SqlValue[]): T | null => all(...args)[0] ?? null,
      run: (...args: SqlValue[]) => this.run(text, args),
    };
  }

  run(text: string, args: SqlValue[] = []) {
    this.sql.run(text, args);
    const changes = this.sql.getRowsModified();
    if (!this.inTransaction) this.onWrite();
    return { changes };
  }

  // shortcut: no nested transactions, add savepoints if the server code starts nesting them
  transaction<T>(fn: () => T) {
    return (): T => {
      this.sql.run('BEGIN');
      this.inTransaction = true;
      try {
        const result = fn();
        this.sql.run('COMMIT');
        return result;
      } catch (e) {
        this.sql.run('ROLLBACK');
        throw e;
      } finally {
        this.inTransaction = false;
        this.onWrite();
      }
    };
  }

  /** The whole database file. sql.js reopens it to export, which resets pragmas. */
  export() {
    const bytes = this.sql.export();
    this.sql.run('PRAGMA foreign_keys = ON');
    return bytes;
  }
}
