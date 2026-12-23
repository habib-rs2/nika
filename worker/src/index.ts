import { applyCredit, createCharge, myBills, TODAY } from './charges';

import { reminders, inbox, markSeen } from './messages';

import { admin, setup, digits } from './admin';

import { expenses, funds, tickets, list } from './work';

import { community, communityList } from './community';

import { office, backupToGitHub } from './office';

import { data } from './data';

export interface Env { DB: D1Database; MANAGER_TOKEN?: string; GITHUB_TOKEN?: string; GITHUB_REPO?: string }

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, message: string) => json({ error: message }, status);
const uuid = () => crypto.randomUUID();

export async function can(env: Env, user: any, code: string) {
  if (user.is_super) return true;
  return !!(await env.DB.prepare(
    `SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id=ur.role_id AND rp.deleted_at IS NULL
     JOIN permissions p ON p.id=rp.permission_id WHERE ur.user_id=? AND ur.deleted_at IS NULL AND p.code=?`
  ).bind(user.id, code).first());
}

async function login(req: Request, env: Env, body: any) {
  const ip = req.headers.get('cf-connecting-ip') ?? '', now = Date.now();
  const hit = await env.DB.prepare(
    `INSERT INTO login_attempts VALUES(?,?,1) ON CONFLICT(ip,minute) DO UPDATE SET n=n+1 RETURNING n`
  ).bind(ip, Math.floor(now / 60000)).first<{ n: number }>();
  if (hit!.n > 10) return fail(429, 'تلاش بیش از حد؛ یک دقیقه صبر کنید');
  const user = await env.DB.prepare(`SELECT * FROM users WHERE phone=? AND password=? AND deleted_at IS NULL`)
    .bind(digits(body.phone), digits(body.password)).first<any>();
  if (!user) return fail(401, 'شماره موبایل یا رمز نادرست است');
  const token = uuid();
  await env.DB.prepare(`UPDATE users SET token=?, updated_at=? WHERE id=?`).bind(token, now, user.id).run();
  return json({ token, id: user.id, name: `${user.first_name} ${user.last_name}` });
}

async function submitPayment(env: Env, user: any, b: any) {
  if (!['current', 'owner'].includes(b.fund) || !Number.isSafeInteger(b.amount) || b.amount <= 0 || !b.tracking_code || !b.paid_date)
    return fail(400, 'اطلاعات پرداخت کامل نیست');
  const col = b.fund === 'current' ? 'tenant_id' : 'owner_id';
  const unit = await env.DB.prepare(`SELECT id FROM units WHERE id=? AND ${col}=? AND deleted_at IS NULL`)
    .bind(b.unit_id ?? '', user.id).first();
  if (!unit) return fail(403, 'این شارژ مربوط به شما نیست');
  const id = b.id ?? uuid(), now = Date.now();
  // Upsert by id, so a retried request never creates a second payment.
  await env.DB.prepare(
    `INSERT INTO payments(id,unit_id,user_id,fund,bill_id,amount,tracking_code,paid_date,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`
  ).bind(id, b.unit_id, user.id, b.fund, b.bill_id ?? null, b.amount, b.tracking_code, b.paid_date, now, now).run();
  return json({ id, status: 'pending' }, 201);
}

async function approve(env: Env, user: any, id: string) {
  const now = Date.now();
  const role = user.is_super ? 'مدیر ارشد' : (await env.DB.prepare(
    `SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id
     JOIN role_permissions rp ON rp.role_id=r.id AND rp.deleted_at IS NULL JOIN permissions p ON p.id=rp.permission_id
     WHERE ur.user_id=? AND ur.deleted_at IS NULL AND p.code='payment.approve'`
  ).bind(user.id).first<{ name: string }>())?.name;
  // One transaction: the chosen bill first, then oldest debt. Any surplus stays as this fund's credit.
  const [, done] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO payment_allocations(id,payment_id,bill_id,amount,created_at,updated_at)
       SELECT lower(hex(randomblob(16))), pid, bid, MIN(remaining, total-before), ?2, ?2 FROM (
         SELECT p.id pid, b.id bid, b.remaining, p.amount total,
           COALESCE(SUM(b.remaining) OVER (ORDER BY b.id IS NOT p.bill_id, b.due_date, b.id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) before
         FROM payments p JOIN bill_balances b ON b.unit_id=p.unit_id AND b.fund=p.fund
         WHERE p.id=?1 AND p.status='pending' AND b.remaining>0 AND b.apply_date<=${TODAY}
       ) WHERE total>before`
    ).bind(id, now),
    env.DB.prepare(`UPDATE payments SET status='approved', reviewer_id=?, reviewer_role=?, updated_at=? WHERE id=? AND status='pending'`)
      .bind(user.id, role ?? '', now, id),
    env.DB.prepare(
      `INSERT INTO messages(id,user_id,kind,body,created_at,updated_at)
       SELECT ?1, u.id, 'thanks', CASE u.gender WHEN 'f' THEN 'سرکار خانم ' ELSE 'جناب آقای ' END || u.first_name || ' ' || u.last_name
         || '، ' || CASE p.fund WHEN 'owner' THEN 'مالک' ELSE 'ساکن' END || ' محترم واحد ' || n.number || '، از پرداخت شما سپاسگزاریم.', ?2, ?2
       FROM payments p JOIN users u ON u.id=p.user_id JOIN units n ON n.id=p.unit_id
       WHERE p.id=?3 AND p.reviewer_id=?4 AND p.updated_at=?2`
    ).bind(uuid(), now, id, user.id),
  ]);
  return done.meta.changes ? json({ status: 'approved' }) : fail(409, 'این پرداخت قبلاً بررسی شده است');
}

export default {
  // Bills whose apply date has arrived absorb any waiting credit.
  async scheduled(_: ScheduledController, env: Env) {
    await env.DB.batch([applyCredit(env), ...reminders(env)]); // credit first, so settled debts get no warning
    await backupToGitHub(env);
  },
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      const path = new URL(req.url).pathname;
      const body: any = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
      if (req.method === 'POST' && path === '/v1/auth/login') return login(req, env, body);
      if (req.method === 'POST' && path === '/v1/setup') return setup(env, body);

      const token = req.headers.get('authorization')?.replace('Bearer ', '');
      const user = token && await env.DB.prepare(`SELECT * FROM users WHERE token=? AND deleted_at IS NULL`).bind(token).first<any>();
      if (!user) return fail(401, 'ابتدا وارد شوید');
      if (/^\/v1\/(archive|letters|backup|profile)(\/|$)/.test(path)) return office(env, user, path, body, req.method);
      if (path.startsWith('/v1/reports/') || path === '/v1/sync') return data(env, user, new URL(req.url), body);
      if (req.method === 'GET' && path === '/v1/me') {
        const { results } = await env.DB.prepare(
          `SELECT id, number, owner_id=?1 AS owner, tenant_id=?1 AS tenant FROM units WHERE (owner_id=?1 OR tenant_id=?1) AND deleted_at IS NULL ORDER BY number`
        ).bind(user.id).all();
        return json({ id: user.id, name: `${user.first_name} ${user.last_name}`, units: results, manager: !!user.is_super || !!(await env.DB.prepare(`SELECT 1 FROM user_roles WHERE user_id=? AND deleted_at IS NULL`).bind(user.id).first()), must_change: results.some(u => u.number === user.password) });
      }
      if (req.method === 'GET' && path === '/v1/payments') {
        const { results } = await env.DB.prepare(
          `SELECT id, fund, amount, paid_date, status, reason FROM payments WHERE user_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`
        ).bind(user.id).all();
        return json({ payments: results });
      }
      if (req.method === 'GET' && path === '/v1/admin') {
        const permissions: string[] = [];
        const { results: codes } = await env.DB.prepare(
          user.is_super ? `SELECT code FROM permissions` : `SELECT DISTINCT p.code FROM user_roles ur
            JOIN role_permissions rp ON rp.role_id=ur.role_id AND rp.deleted_at IS NULL
            JOIN permissions p ON p.id=rp.permission_id WHERE ur.deleted_at IS NULL AND ur.user_id=?`
        ).bind(...(user.is_super ? [] : [user.id])).all<{ code: string }>();
        permissions.push(...codes.map(c => c.code));
        const rows = async (allowed: boolean, sql: string) => allowed ? (await env.DB.prepare(sql).all()).results : [];
        return json({
          is_super: user.is_super,
          permissions,
          pending: await rows(permissions.includes('payment.pending'),
            `SELECT p.id, p.fund, p.amount, p.tracking_code, p.paid_date, u.number AS unit FROM payments p
             JOIN units u ON u.id=p.unit_id WHERE p.status='pending' AND p.deleted_at IS NULL ORDER BY p.created_at`),
          users: await rows(permissions.includes('user.link_unit'),
            `SELECT id, first_name || ' ' || last_name AS name, phone FROM users WHERE deleted_at IS NULL ORDER BY last_name`),
        });
      }
      if (req.method === 'GET' && path === '/v1/bills') return myBills(env, user);
      if (req.method === 'GET' && path === '/v1/messages') return inbox(env, user);
      if (req.method === 'GET' && path === '/v1/funds') return funds(env);
      if (req.method === 'GET' && (path === '/v1/expenses' || path === '/v1/tickets')) return list(env, user, path.slice(4) as 'expenses' | 'tickets');
      if (req.method === 'GET' && /^\/v1\/(calendar|announcements|board)$/.test(path)) return communityList(env, user, path);
      if (req.method === 'GET' && path === '/v1/roles') return admin(env, user, path, body);
      if (req.method !== 'POST') return fail(404, 'یافت نشد');

      if (path === '/v1/auth/password') {
        if (!body.password || body.password.length < 4) return fail(400, 'رمز حداقل ۴ نویسه باشد');
        await env.DB.prepare(`UPDATE users SET password=?, token=NULL, updated_at=? WHERE id=?`).bind(digits(body.password), Date.now(), user.id).run();
        return json({ ok: true });
      }
      if (path === '/v1/messages/seen') return markSeen(env, user, body.id);
      if (path === '/v1/charges') return createCharge(env, user, body);
      if (/^\/v1\/(users|units|roles)(\/|$)/.test(path)) return admin(env, user, path, body);
      if (path.startsWith('/v1/expenses')) return expenses(env, user, path, body);
      if (path.startsWith('/v1/tickets')) return tickets(env, user, path, body);
      if (/^\/v1\/(announcements|calendar|board|messages\/managers)(\/|$)/.test(path)) return community(env, user, path, body);
      if (path === '/v1/payments') return submitPayment(env, user, body);

      const [, id, action] = path.match(/^\/v1\/payments\/([\w-]+)\/(approve|reject|cancel)$/) ?? [];
      if (!id) return fail(404, 'یافت نشد');
      if (action === 'cancel' ? !user.is_super : !(await can(env, user, `payment.${action}`))) return fail(403, 'دسترسی ندارید');
      if (action === 'approve') return approve(env, user, id);
      if (!body.reason) return fail(400, 'ذکر دلیل الزامی است');
      const [from, to] = action === 'reject' ? ['pending', 'rejected'] : ['approved', 'cancelled'];
      const now = Date.now();
      const [done] = await env.DB.batch([
        env.DB.prepare(`UPDATE payments SET status=?, reason=?, reviewer_id=?, updated_at=? WHERE id=? AND status=?`)
          .bind(to, body.reason, user.id, now, id, from),
        env.DB.prepare(
          `INSERT INTO messages(id,user_id,kind,body,created_at,updated_at)
           SELECT ?1, u.id, 'payment', CASE u.gender WHEN 'f' THEN 'سرکار خانم ' ELSE 'جناب آقای ' END || u.first_name || ' ' || u.last_name
             || '، ' || CASE p.fund WHEN 'owner' THEN 'مالک' ELSE 'ساکن' END || ' محترم واحد ' || n.number || '، ' || ?5 || p.reason, ?2, ?2
           FROM payments p JOIN users u ON u.id=p.user_id JOIN units n ON n.id=p.unit_id WHERE p.id=?3 AND p.updated_at=?2 AND p.status=?4`
        ).bind(uuid(), now, id, to, action === 'reject' ? 'پرداخت شما رد شد. دلیل: ' : 'تأیید پرداخت شما لغو شد. دلیل: '),
      ]);
      return done.meta.changes ? json({ status: to }) : fail(409, 'وضعیت پرداخت اجازه این کار را نمی‌دهد');
    } catch (e) {
      console.error(e);
      return fail(500, 'خطای سرور');
    }
  },
};
