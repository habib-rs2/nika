import type { Env } from './index';

export const TODAY = `date('now','+210 minutes')`; // Tehran

// Spends unallocated money of approved payments on open, already-applied bills (same unit and fund).
// Payments and bills are laid out as running-total ranges; each overlap is one allocation.
export const applyCredit = (env: Env) => env.DB.prepare(
  `WITH pay AS (
     SELECT id, unit_id, fund, SUM(free) OVER w - free AS s, SUM(free) OVER w AS e FROM (
       SELECT p.id, p.unit_id, p.fund, p.paid_date, p.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
         WHERE a.payment_id=p.id AND a.deleted_at IS NULL),0) AS free
       FROM payments p WHERE p.status='approved' AND p.deleted_at IS NULL)
     WHERE free>0 WINDOW w AS (PARTITION BY unit_id,fund ORDER BY paid_date,id ROWS UNBOUNDED PRECEDING)),
   due AS (
     SELECT id, unit_id, fund, SUM(remaining) OVER w - remaining AS s, SUM(remaining) OVER w AS e
     FROM bill_balances WHERE remaining>0 AND apply_date<=${TODAY}
     WINDOW w AS (PARTITION BY unit_id,fund ORDER BY due_date,id ROWS UNBOUNDED PRECEDING))
   INSERT INTO payment_allocations(id,payment_id,bill_id,amount,created_at,updated_at)
   SELECT lower(hex(randomblob(16))), pay.id, due.id, MIN(pay.e,due.e)-MAX(pay.s,due.s), ?1, ?1
   FROM pay JOIN due ON due.unit_id=pay.unit_id AND due.fund=pay.fund AND pay.s<due.e AND due.s<pay.e`
).bind(Date.now());

const isDate = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const isMoney = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0;

export async function createCharge(env: Env, user: any, c: any) {
  if (!user.is_super) return Response.json({ error: 'فقط مدیر ارشد' }, { status: 403 });
  const parts: any[] = c.fund === 'owner' && c.parts?.length ? c.parts : [{ amount: c.amount, due_date: c.due_date }];
  const methodOk = c.fund === 'owner' ? c.method === 'fixed'
    : c.fund === 'current' && ['fixed', 'residents', 'area'].includes(c.method);
  if (!methodOk || !c.title || !isDate(c.apply_date) || !parts.every(p => isMoney(p.amount) && isDate(p.due_date)))
    return Response.json({ error: 'اطلاعات شارژ نادرست است' }, { status: 400 });
  if (c.method !== 'fixed') {
    const missing = await env.DB.prepare(
      `SELECT number FROM units WHERE deleted_at IS NULL AND COALESCE(${c.method === 'area' ? 'area' : 'residents'},-1)<0`
    ).all();
    if (missing.results.length)
      return Response.json({ error: 'متراژ یا نفرات این واحدها ثبت نشده', units: missing.results }, { status: 400 });
  }
  const id = c.id ?? crypto.randomUUID(), now = Date.now();
  const factor = c.method === 'area' ? 'area' : c.method === 'residents' ? 'residents' : '1';
  // Bills go first and are skipped if the charge already exists, so a retry never bills twice.
  await env.DB.batch([
    ...parts.map(p => env.DB.prepare(
      `INSERT INTO bills(id,charge_id,unit_id,fund,amount,apply_date,due_date,created_at,updated_at)
       SELECT lower(hex(randomblob(16))), ?1, id, ?2, CAST(ROUND(?3*${factor}) AS INTEGER), ?4, ?5, ?6, ?6
       FROM units WHERE deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM charges WHERE id=?1)`
    ).bind(id, c.fund, p.amount, c.apply_date, p.due_date, now)),
    env.DB.prepare(
      `INSERT INTO charges(id,fund,title,method,amount,apply_date,due_date,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`
    ).bind(id, c.fund, c.title, c.method, parts.reduce((s, p) => s + p.amount, 0), c.apply_date, parts[0].due_date, now, now),
    applyCredit(env),
  ]);
  return Response.json({ id }, { status: 201 });
}

export async function myBills(env: Env, user: any) {
  const mine = (t: string) => `((${t}.fund='current' AND u.tenant_id=?1) OR (${t}.fund='owner' AND u.owner_id=?1))`;
  const [bills, credit] = await env.DB.batch([
    env.DB.prepare(
      `SELECT b.id, b.unit_id, u.number AS unit, b.fund, b.amount, b.remaining, b.due_date FROM bill_balances b
       JOIN units u ON u.id=b.unit_id WHERE ${mine('b')} AND b.apply_date<=${TODAY} ORDER BY b.due_date DESC`
    ).bind(user.id),
    env.DB.prepare(
      `SELECT p.unit_id, p.fund, SUM(p.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
         WHERE a.payment_id=p.id AND a.deleted_at IS NULL),0)) AS credit
       FROM payments p JOIN units u ON u.id=p.unit_id
       WHERE p.status='approved' AND p.deleted_at IS NULL AND ${mine('p')} GROUP BY p.unit_id, p.fund`
    ).bind(user.id),
  ]);
  return Response.json({ bills: bills.results, credit: credit.results });
}
