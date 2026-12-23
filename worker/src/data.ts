import { can, type Env } from './index';
import { TABLES } from './office';
import { TODAY } from './charges';

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, message: string) => json({ error: message }, status);

export async function data(env: Env, user: any, url: URL, b: any) {
  const path = url.pathname, q = (k: string) => url.searchParams.get(k);
  const all = async (sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).all()).results;

  if (path === '/v1/reports/finance') { // ?unit=&fund=&from=&to=&category=
    if (!(await can(env, user, 'report.finance'))) return fail(403, 'دسترسی ندارید');
    const [unit, fund, from, to, category] = ['unit', 'fund', 'from', 'to', 'category'].map(q);
    const range = (date: string) => `(?1 IS NULL OR fund=?1) AND (?2 IS NULL OR ${date}>=?2) AND (?3 IS NULL OR ${date}<=?3)`;
    return json({
      payments: await all(`SELECT * FROM payments WHERE status='approved' AND deleted_at IS NULL AND ${range('paid_date')}
        AND (?4 IS NULL OR unit_id=?4)`, fund, from, to, unit),
      expenses: await all(`SELECT * FROM expenses WHERE status='final' AND deleted_at IS NULL AND ${range('expense_date')}
        AND (?4 IS NULL OR category=?4)`, fund, from, to, category),
      debts: await all(`SELECT u.number AS unit, b.fund, SUM(b.remaining) AS debt FROM bill_balances b JOIN units u ON u.id=b.unit_id
        WHERE b.remaining>0 AND b.apply_date<=${TODAY} AND (?1 IS NULL OR b.fund=?1) AND (?2 IS NULL OR u.id=?2)
        GROUP BY u.id, b.fund`, fund, unit),
    });
  }
  if (path === '/v1/reports/info') {
    if (!(await can(env, user, 'report.info'))) return fail(403, 'دسترسی ندارید');
    return json({
      tickets: await all(`SELECT category, status, COUNT(*) AS n, AVG(updated_at-created_at) AS avg_ms FROM tickets
        WHERE deleted_at IS NULL GROUP BY category, status`),
      activity: await all(`SELECT u.id, u.first_name, u.last_name,
        (SELECT COUNT(*) FROM board_messages WHERE user_id=u.id AND deleted_at IS NULL) AS posts,
        (SELECT COUNT(*) FROM board_comments WHERE user_id=u.id AND deleted_at IS NULL) AS comments,
        (SELECT COUNT(*) FROM board_reactions WHERE user_id=u.id AND deleted_at IS NULL) AS reactions
        FROM users u WHERE u.deleted_at IS NULL`),
    });
  }
  if (path === '/v1/reports/changes') {
    if (!(await can(env, user, 'user.approve_changes'))) return fail(403, 'دسترسی ندارید');
    return json({ changes: await all(`SELECT c.id, c.changes, c.reason, u.first_name, u.last_name FROM user_changes c
      JOIN users u ON u.id=c.user_id WHERE c.status='pending' ORDER BY c.created_at`) });
  }

  // Push rows from the desktop app or a backup file. Newer updated_at wins; on a tie the online row stays.
  if (path === '/v1/sync') {
    if (!user.is_super) return fail(403, 'فقط مدیر ارشد'); // it can write any table
    if (!TABLES.includes(b.table) || !Array.isArray(b.rows) || b.rows.length > 40)
      return fail(400, 'جدول نامعتبر یا بیش از ۴۰ ردیف');
    const columns = (await all(`PRAGMA table_info(${b.table})`)).map((c: any) => c.name as string);
    const errors: { id: string; error: string }[] = [];
    for (const row of b.rows) {
      const cols = columns.filter(c => c in row && c !== 'password' && c !== 'token');
      if (!cols.includes('id') || !cols.includes('updated_at')) { errors.push({ id: row.id, error: 'id/updated_at' }); continue; }
      const values = cols.map(c => row[c]);
      const set = cols.filter(c => c !== 'id').map(c => `${c}=excluded.${c}`).join(',');
      const insert = [...cols];
      // New users get an unguessable password until the super admin resets it.
      if (b.table === 'users') { insert.push('password'); values.push(crypto.randomUUID()); }
      try {
        await env.DB.prepare(`INSERT INTO ${b.table}(${insert.join(',')}) VALUES(${insert.map(() => '?').join(',')})
          ON CONFLICT(id) DO UPDATE SET ${set} WHERE excluded.updated_at > COALESCE(${b.table}.updated_at,0)`).bind(...values).run();
      } catch (e) {
        console.error(e);
        errors.push({ id: row.id, error: String(e) });
      }
    }
    return json({ errors });
  }
  return fail(404, 'یافت نشد');
}
