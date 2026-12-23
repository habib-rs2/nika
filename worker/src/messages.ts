import type { Env } from './index';
import { TODAY } from './charges';

const HELLO = `CASE u.gender WHEN 'f' THEN 'سرکار خانم ' ELSE 'جناب آقای ' END || u.first_name || ' ' || u.last_name || '، '`;

// Message ids are derived from (event, date, user), so a repeated cron run adds nothing.
export function reminders(env: Env) {
  const now = Date.now();
  return [
    env.DB.prepare(
      `WITH d AS (SELECT b.*, CAST(julianday(${TODAY})-julianday(b.due_date) AS INTEGER) AS late
         FROM bill_balances b WHERE b.apply_date<=${TODAY})
       INSERT INTO messages(id,user_id,kind,body,created_at,updated_at)
       SELECT 'due:'||d.id||':'||${TODAY}, u.id, CASE WHEN d.late>0 THEN 'warning' ELSE 'reminder' END,
         ${HELLO} || CASE d.fund WHEN 'owner' THEN 'مالک' ELSE 'ساکن' END || ' محترم واحد ' || n.number || '، ' ||
         CASE WHEN d.late<0 THEN 'سررسید ' WHEN d.late=0 THEN 'امروز سررسید ' ELSE 'اخطار: سررسید گذشته و هنوز بدهی دارید؛ ' END ||
         CASE d.fund WHEN 'owner' THEN 'شارژ مالکانه' ELSE 'شارژ ماهیانه' END ||
         CASE WHEN d.late<0 THEN ' نزدیک است.' WHEN d.late=0 THEN ' است.' ELSE ' را تسویه کنید.' END, ?1, ?1
       FROM d JOIN units n ON n.id=d.unit_id AND n.deleted_at IS NULL
       JOIN users u ON u.id=CASE d.fund WHEN 'owner' THEN n.owner_id ELSE n.tenant_id END AND u.deleted_at IS NULL
       WHERE (d.late=0 OR d.late=CASE d.fund WHEN 'owner' THEN -7 ELSE -2 END
         OR (d.late>0 AND d.remaining>0 AND d.late % CASE d.fund WHEN 'owner' THEN 7 ELSE 3 END=0))
       ON CONFLICT(id) DO NOTHING`
    ).bind(now),
    env.DB.prepare(
      `WITH ending AS (SELECT * FROM units WHERE deleted_at IS NULL AND contract_end=date(${TODAY},'+1 month')),
       target AS (
         SELECT e.id unit_id, e.number, e.owner_id user_id, 2 AS rank FROM ending e
         UNION ALL SELECT id, number, tenant_id, 1 FROM ending
         UNION ALL SELECT e.id, e.number, m.id, 0 FROM ending e JOIN users m
           ON m.is_super=1 OR EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=m.id AND r.deleted_at IS NULL))
       INSERT INTO messages(id,user_id,kind,body,created_at,updated_at)
       SELECT 'end:'||t.unit_id||':'||${TODAY}||':'||u.id, u.id, 'contract',
         ${HELLO} || 'واحد ' || t.number || ': موعد پایان قرارداد نزدیک است — هرچه سریع‌تر نسبت به انجام تسویه‌های مالی اقدام کنید.' ||
         CASE MAX(t.rank) WHEN 2 THEN ' در صورت عدم انجام تسویه توسط ساکن، مسئولیت پرداخت تعهدات مالی باقی‌مانده به عهده مالک می‌باشد.' ELSE '' END, ?1, ?1
       FROM target t JOIN users u ON u.id=t.user_id AND u.deleted_at IS NULL
       WHERE true GROUP BY t.unit_id, u.id
       ON CONFLICT(id) DO NOTHING`
    ).bind(now),
  ];
}

export async function inbox(env: Env, user: any) {
  const { results } = await env.DB.prepare(
    `SELECT id, kind, body, seen_at, created_at FROM messages WHERE user_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`
  ).bind(user.id).all();
  return Response.json({ messages: results });
}

// Seen time is recorded for warnings only, and only the first time.
export async function markSeen(env: Env, user: any, id: string) {
  const now = Date.now();
  await env.DB.prepare(`UPDATE messages SET seen_at=?1, updated_at=?1 WHERE id=?2 AND user_id=?3 AND kind='warning' AND seen_at IS NULL`)
    .bind(now, id ?? '', user.id).run();
  return Response.json({ ok: true });
}
