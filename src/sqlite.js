'use strict';
// Thin wrapper over Node's built-in SQLite (node:sqlite, Node 22.5+), so no C++ build tools are needed.
// It offers the small subset of the better-sqlite3 API this project uses: prepare/exec/pragma/transaction.
const { DatabaseSync } = require('node:sqlite');

class Database {
  constructor(file) {
    this.raw = new DatabaseSync(file);
    this.depth = 0;
  }
  exec(sql) { return this.raw.exec(sql); }
  pragma(text) { return this.raw.prepare('PRAGMA ' + text).all(); }
  prepare(sql) {
    const st = this.raw.prepare(sql);
    return {
      run: (...a) => st.run(...a),
      get: (...a) => st.get(...a),
      all: (...a) => st.all(...a)
    };
  }
  // Returns a function that runs `fn` atomically. Nested calls become savepoints.
  transaction(fn) {
    const self = this;
    return function (...args) {
      const nested = self.depth > 0;
      const name = 'sp' + self.depth;
      self.raw.exec(nested ? `SAVEPOINT ${name}` : 'BEGIN IMMEDIATE');
      self.depth++;
      try {
        const out = fn.apply(this, args);
        self.depth--;
        self.raw.exec(nested ? `RELEASE ${name}` : 'COMMIT');
        return out;
      } catch (e) {
        self.depth--;
        try { self.raw.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : 'ROLLBACK'); } catch (_) { /* ignore */ }
        throw e;
      }
    };
  }
}
module.exports = Database;
