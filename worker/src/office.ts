import { can, type Env } from './index';
import { digits } from './admin';

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, message: string) => json({ error: message }, status);

// TYPE.yy.mm.nnn in the Jalali calendar; the sequence runs per type across the year.
async function register(env: Env, type: 'RPT' | 'LTR' | 'DOC', title: string, body: string) {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Tehran' })
    .formatToParts(new Date());
  const get = (t: string) => parts.find(p => p.type === t)!.value;
  const yy = get('year').slice(-2), mm = get('month'), now = Date.now();
  return env.DB.prepare(
    `INSERT INTO archive(id,number,type,title,body,created_at,updated_at)
     SELECT ?1, ?2 || '.' || ?3 || '.' || ?4 || '.' || printf('%03d', COALESCE(MAX(CAST(substr(number,11) AS INTEGER)),0)+1), ?2, ?5, ?6, ?7, ?7
     FROM archive WHERE type=?2 AND substr(number,5,2)=?3 RETURNING id, number`
  ).bind(crypto.randomUUID(), type, yy, mm, title, body, now).first();
}

export async function office(env: Env, user: any, path: string, b: any, method: string) {
  const now = Date.now();
  if (path === '/v1/archive' && method === 'GET') {
    if (!(await can(env, user, 'archive.view'))) return fail(403, 'دسترسی ندارید');
    return json({ documents: (await env.DB.prepare(`SELECT id,number,type,title,body,created_at FROM archive ORDER BY created_at DESC`).all()).results });
  }
  if (path === '/v1/letters') {
    if (!(await can(env, user, 'letter.issue'))) return fail(403, 'دسترسی ندارید');
    if (!b.title || !b.body) return fail(400, 'عنوان و متن نامه الزامی است');
    return json(await register(env, 'LTR', b.title, b.body), 201);
  }
  if (path === '/v1/profile/changes') {
    const changes: Record<string, string> = {};
    for (const k of ['first_name', 'last_name', 'gender', 'phone']) if (b[k]) changes[k] = k === 'phone' ? digits(b[k]) : String(b[k]).trim();
    if (!Object.keys(changes).length || (changes.gender && !['m', 'f'].includes(changes.gender))) return fail(400, 'تغییری معتبر نیست');
    if (changes.phone && (!/^09\d{9}$/.test(changes.phone) || !b.reason)) return fail(400, 'شماره معتبر و ذکر علت الزامی است');
    await env.DB.prepare(`INSERT INTO user_changes(id,user_id,changes,reason,created_at,updated_at) VALUES(?,?,?,?,?,?)`)
      .bind(crypto.randomUUID(), user.id, JSON.stringify(changes), b.reason ?? null, now, now).run();
    return json({ status: 'pending' }, 201);
  }
  const [, id, decision] = path.match(/^\/v1\/profile\/changes\/([\w-]+)\/(approve|reject)$/) ?? [];
  if (id) {
    if (!(await can(env, user, 'user.approve_changes'))) return fail(403, 'دسترسی ندارید');
    const row = await env.DB.prepare(
      `SELECT c.changes, u.is_super, EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.deleted_at IS NULL) AS manager
       FROM user_changes c JOIN users u ON u.id=c.user_id WHERE c.id=? AND c.status='pending'`).bind(id).first<any>();
    if (!row) return fail(409, 'این درخواست قبلاً بررسی شده است');
    // A manager's phone is their login, so only the super admin decides it.
    if ((row.is_super || row.manager) && JSON.parse(row.changes).phone && !user.is_super) return fail(403, 'فقط مدیر ارشد');
    const statements = [env.DB.prepare(`UPDATE user_changes SET status=?, updated_at=? WHERE id=? AND status='pending'`)
      .bind(decision === 'approve' ? 'approved' : 'rejected', now, id)];
    if (decision === 'approve') statements.push(env.DB.prepare(
      `UPDATE users SET first_name=COALESCE(json_extract(c.changes,'$.first_name'),first_name),
         last_name=COALESCE(json_extract(c.changes,'$.last_name'),last_name), gender=COALESCE(json_extract(c.changes,'$.gender'),gender),
         phone=COALESCE(json_extract(c.changes,'$.phone'),phone), updated_at=?1
       FROM user_changes c WHERE c.id=?2 AND c.status='approved' AND c.updated_at=?1 AND users.id=c.user_id`).bind(now, id));
    await env.DB.batch(statements); // a duplicate phone fails the whole batch
    return json({ ok: true });
  }
  if (path === '/v1/backup') {
    if (!(await can(env, user, 'backup.create'))) return fail(403, 'دسترسی ندارید');
    return json(await snapshot(env));
  }
  return fail(404, 'یافت نشد');
}

export const TABLES = ['users', 'units', 'roles', 'permissions', 'role_permissions', 'user_roles', 'user_changes', 'charges', 'bills', 'payments',
  'payment_allocations', 'receipts', 'expenses', 'tickets', 'announcements', 'calendar_events', 'board_messages', 'board_comments',
  'board_reactions', 'messages', 'archive', 'settings'];

// Passwords and login tokens are deliberately left out of every backup.
async function snapshot(env: Env) {
  const results = await env.DB.batch(TABLES.map(t => env.DB.prepare(`SELECT * FROM ${t}`)));
  return Object.fromEntries(TABLES.map((t, i) => [t, (results[i].results as any[]).map(({ password, token, ...row }) => row)]));
}

export async function backupToGitHub(env: Env) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return console.error('backup skipped: GitHub is not configured');
  const bytes = new TextEncoder().encode(JSON.stringify(await snapshot(env)));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const day = new Date().toISOString().slice(0, 10);
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/contents/backups/${day}.json`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, 'user-agent': 'building-api' },
    body: JSON.stringify({ message: `backup ${day}`, content: btoa(binary) }),
  });
  if (!res.ok) console.error('backup failed', res.status);
}
