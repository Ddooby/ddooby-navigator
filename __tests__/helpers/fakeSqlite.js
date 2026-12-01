// expo-sqlite 대역: walkDb/walkStorage/legacyImport가 쓰는 문장만 해석한다(그 밖의 SQL은 오류).
// 트랜잭션은 시작 시 행을 복사해 두고, 오류가 나면 되돌린다. hooks.failRun으로 실패를 주입한다.
const state = { rows: [], version: 0, rowid: 0, opened: 0, tableCreated: false };
const hooks = { failRun: null };

function reset() {
  state.rows = [];
  state.version = 0;
  state.rowid = 0;
  state.opened = 0;
  state.tableCreated = false;
  hooks.failRun = null;
}

const flat = (params) => (params.length === 1 && Array.isArray(params[0]) ? params[0] : params);
const norm = (sql) => sql.replace(/\s+/g, ' ').trim();

function makeApi() {
  const api = {
    async execAsync(source) {
      const sql = norm(source);
      if (/CREATE TABLE IF NOT EXISTS walks/.test(sql)) state.tableCreated = true;
      const m = /PRAGMA user_version = (\d+)/.exec(sql);
      if (m) state.version = Number(m[1]);
    },
    async getFirstAsync(source, ...params) {
      const sql = norm(source);
      const p = flat(params);
      if (sql === 'PRAGMA user_version') return { user_version: state.version };
      if (sql === 'SELECT 1 AS found FROM walks WHERE id = ?') {
        return state.rows.some((r) => r.id === p[0]) ? { found: 1 } : null;
      }
      throw new Error(`fakeSqlite: 지원하지 않는 getFirst ${sql}`);
    },
    async getAllAsync(source) {
      const sql = norm(source);
      if (sql === 'SELECT record FROM walks ORDER BY startedAt DESC, rowid DESC') {
        const rows = [...state.rows].sort((a, b) => {
          const sa = a.startedAt ?? -Infinity;
          const sb = b.startedAt ?? -Infinity;
          return sb - sa || b.rowid - a.rowid;
        });
        return rows.map((r) => ({ record: r.record }));
      }
      if (sql === 'SELECT id, record FROM walks') return state.rows.map((r) => ({ id: r.id, record: r.record }));
      if (sql === 'SELECT id FROM walks') return state.rows.map((r) => ({ id: r.id }));
      throw new Error(`fakeSqlite: 지원하지 않는 getAll ${sql}`);
    },
    async runAsync(source, ...params) {
      const sql = norm(source);
      const p = flat(params);
      if (hooks.failRun && hooks.failRun(sql, p)) throw new Error('fake sqlite run fail');
      if (sql.startsWith('INSERT OR IGNORE INTO walks')) {
        const [id, startedAt, endedAt, src, record, importedAt] = p;
        if (state.rows.some((r) => r.id === id)) return { changes: 0 };
        state.rowid += 1;
        state.rows.push({ id, startedAt, endedAt, source: src, record, importedAt, rowid: state.rowid });
        return { changes: 1 };
      }
      if (sql === 'DELETE FROM walks WHERE id = ?') {
        const before = state.rows.length;
        state.rows = state.rows.filter((r) => r.id !== p[0]);
        return { changes: before - state.rows.length };
      }
      throw new Error(`fakeSqlite: 지원하지 않는 run ${sql}`);
    },
    async withExclusiveTransactionAsync(task) {
      const snapshot = { rows: state.rows.map((r) => ({ ...r })), version: state.version, rowid: state.rowid };
      try {
        await task(api);
      } catch (e) {
        state.rows = snapshot.rows;
        state.version = snapshot.version;
        state.rowid = snapshot.rowid;
        throw e;
      }
    },
  };
  return api;
}

async function openDatabaseAsync() {
  state.opened += 1;
  return makeApi();
}

module.exports = { __esModule: true, openDatabaseAsync, state, hooks, reset };
