import { can, type Env } from './index';

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, message: string) => json({ error: message }, status);

const EXPENSE_CATEGORIES = ['قبوض جاری', 'حقوق و دستمزد', 'نظافت و نگهداری', 'تعمیرات و تأسیسات', 'سایر'];
const TICKET_CATEGORIES = ['تعمیرات', 'نظافت و بهداشت', 'امنیت', 'شکایات', 'پیشنهادات', 'سوالات', 'درخواست‌های اداری', 'سایر'];

export async function expenses(env: Env, user: any, path: string, b: any) {
  const now = Date.now();
  if (path === '/v1/expenses') { // create, or fix and resend after the finance manager's rejection
    if (!(await can(env, user, 'expense.create'))) return fail(403, 'دسترسی ندارید');
    if (!['current', 'owner'].includes(b.fund) || !EXPENSE_CATEGORIES.includes(b.category) || !b.title ||
        !Number.isSafeInteger(b.amount) || b.amount <= 0 || !b.expense_date)
      return fail(400, 'اطلاعات هزینه کامل نیست');
    const id = b.id ?? crypto.randomUUID();
    const r = await env.DB.prepare(
      `INSERT INTO expenses(id,fund,category,title,description,priority,amount,expense_date,invoice_no,ticket_id,creator_id,created_at,updated_at)
       VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?12)
       ON CONFLICT(id) DO UPDATE SET fund=?2, category=?3, title=?4, description=?5, priority=?6, amount=?7, expense_date=?8,
         invoice_no=?9, ticket_id=?10, status='requested', reason=NULL, updated_at=?12
         WHERE status='finance_rejected' AND creator_id=?11`
    ).bind(id, b.fund, b.category, b.title, b.description ?? '', b.priority === 'فوری' ? 'فوری' : 'عادی', b.amount,
      b.expense_date, b.invoice_no ?? null, b.ticket_id ?? null, user.id, now).run();
    return r.meta.changes ? json({ id }) : fail(409, 'این هزینه قابل ویرایش نیست');
  }

  const [, id, step, decision] = path.match(/^\/v1\/expenses\/([\w-]+)\/(finance|final)\/(approve|reject)$/) ?? [];
  if (!id) return fail(404, 'یافت نشد');
  if (!(await can(env, user, `expense.${step}`))) return fail(403, 'دسترسی ندارید');
  const ok = decision === 'approve';
  if (!ok && !b.reason) return fail(400, 'ذکر دلیل الزامی است');
  const from = step === 'finance' ? 'requested' : 'finance_ok';
  const to = step === 'finance' ? (ok ? 'finance_ok' : 'finance_rejected') : (ok ? 'final' : 'chair_rejected');
  const column = step === 'finance' ? 'finance_id' : 'chair_id';
  const [done] = await env.DB.batch([
    env.DB.prepare(`UPDATE expenses SET status=?, ${column}=?, reason=?, updated_at=? WHERE id=? AND status=?`)
      .bind(to, user.id, ok ? null : b.reason, now, id, from),
    env.DB.prepare(
      `INSERT INTO messages(id,user_id,kind,body,created_at,updated_at)
       SELECT ?1, creator_id, 'expense', 'هزینه «' || title || '» تأیید نهایی شد.', ?2, ?2
       FROM expenses WHERE id=?3 AND status='final' AND updated_at=?2`
    ).bind(crypto.randomUUID(), now, id),
  ]);
  return done.meta.changes ? json({ status: to }) : fail(409, 'وضعیت هزینه اجازه این کار را نمی‌دهد');
}

// Balance = approved payments − finally approved expenses, per fund.
export async function funds(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT f.fund,
       COALESCE((SELECT SUM(amount) FROM payments WHERE fund=f.fund AND status='approved' AND deleted_at IS NULL),0)
       - COALESCE((SELECT SUM(amount) FROM expenses WHERE fund=f.fund AND status='final' AND deleted_at IS NULL),0) AS balance
     FROM (SELECT 'current' AS fund UNION ALL SELECT 'owner') f`
  ).all();
  return json({ funds: results });
}

export async function tickets(env: Env, user: any, path: string, b: any) {
  const now = Date.now();
  if (path === '/v1/tickets') {
    const unit = await env.DB.prepare(`SELECT 1 FROM units WHERE id=?1 AND (owner_id=?2 OR tenant_id=?2) AND deleted_at IS NULL`)
      .bind(b.unit_id ?? '', user.id).first();
    if (!unit) return fail(403, 'فقط مالک یا ساکن واحد');
    if (!TICKET_CATEGORIES.includes(b.category) || !b.title || !b.body) return fail(400, 'اطلاعات درخواست کامل نیست');
    const id = b.id ?? crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO tickets(id,user_id,unit_id,category,priority,title,body,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`
    ).bind(id, user.id, b.unit_id, b.category, b.priority === 'فوری' ? 'فوری' : 'عادی', b.title, b.body, now, now).run();
    return json({ id }, 201);
  }

  const id = path.match(/^\/v1\/tickets\/([\w-]+)\/status$/)?.[1];
  if (!id) return fail(404, 'یافت نشد');
  // target status -> statuses it may come from
  const flow: Record<string, string[]> = {
    accepted: ['open'], in_progress: ['accepted'], done: ['in_progress'],
    rejected: ['open', 'accepted', 'in_progress'], closed: ['done'],
  };
  if (!Object.hasOwn(flow, b.status)) return fail(400, 'وضعیت نامعتبر است');
  const closing = b.status === 'closed'; // only the person who filed it
  if (!closing && !(await can(env, user, 'ticket.manage'))) return fail(403, 'دسترسی ندارید');
  const r = await env.DB.prepare(
    `UPDATE tickets SET status=?1, assigned_role_id=COALESCE(?2,assigned_role_id), updated_at=?3
     WHERE id=?4 AND status IN (SELECT value FROM json_each(?5)) AND (?6=0 OR user_id=?7)`
  ).bind(b.status, closing ? null : b.role_id ?? null, now, id, JSON.stringify(flow[b.status]), closing ? 1 : 0, user.id).run();
  return r.meta.changes ? json({ status: b.status }) : fail(409, 'تغییر وضعیت ممکن نیست');
}

export async function list(env: Env, user: any, kind: 'expenses' | 'tickets') {
  let all = false;
  for (const code of kind === 'tickets' ? ['ticket.manage'] : ['expense.create', 'expense.finance', 'expense.final', 'report.finance'])
    all ||= await can(env, user, code);
  if (!all && kind === 'expenses') return fail(403, 'دسترسی ندارید');
  const q = all ? env.DB.prepare(`SELECT * FROM ${kind} WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 200`)
    : env.DB.prepare(`SELECT * FROM tickets WHERE user_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 200`).bind(user.id);
  return json({ [kind]: (await q.all()).results });
}
