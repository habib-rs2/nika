import { can, type Env } from './index';

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, message: string) => json({ error: message }, status);

// Persian and Arabic digits to ASCII, so phones and passwords match on any keyboard.
export const digits = (s: unknown) =>
  String(s ?? '').trim().replace(/[۰-۹٠-٩]/g, d => String(d.charCodeAt(0) & 15));

async function insertUser(env: Env, b: any, password: string, isSuper: number) {
  const phone = digits(b.phone);
  if (!/^09\d{9}$/.test(phone) || !b.first_name || !b.last_name || !['m', 'f'].includes(b.gender) || !password)
    return fail(400, 'اطلاعات کاربر کامل نیست');
  if (await env.DB.prepare(`SELECT 1 FROM users WHERE phone=?`).bind(phone).first())
    return fail(409, 'این شماره موبایل قبلاً ثبت شده است');
  const id = crypto.randomUUID(), now = Date.now();
  await env.DB.prepare(
    `INSERT INTO users(id,phone,password,first_name,last_name,gender,is_super,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`
  ).bind(id, phone, password, b.first_name, b.last_name, b.gender, isSuper, now, now).run();
  return json({ id }, 201);
}

// One-time: creates the first super admin, guarded by the MANAGER_TOKEN secret.
export async function setup(env: Env, b: any) {
  if (!env.MANAGER_TOKEN || b.manager_token !== env.MANAGER_TOKEN) return fail(403, 'توکن راه‌اندازی نادرست است');
  if (await env.DB.prepare(`SELECT 1 FROM users WHERE is_super=1 AND deleted_at IS NULL`).first())
    return fail(409, 'مدیر ارشد قبلاً ساخته شده است');
  return insertUser(env, b, digits(b.password), 1);
}

export async function admin(env: Env, user: any, path: string, b: any) {
  const now = Date.now();
  const need = async (code: string) => (await can(env, user, code)) ? null : fail(403, 'دسترسی ندارید');

  if (path === '/v1/users') // initial password = unit number
    return (await need('user.create')) ?? insertUser(env, b, digits(b.unit_number), 0);

  if (path === '/v1/users/reset-password') {
    const denied = await need('user.reset_password');
    if (denied) return denied;
    const password = digits(b.password);
    if (password.length < 1) return fail(400, 'رمز جدید را وارد کنید');
    // Only the super admin may reset a manager, otherwise this permission could take over any account.
    const r = await env.DB.prepare(
      `UPDATE users SET password=?1, token=NULL, updated_at=?2 WHERE id=?3 AND deleted_at IS NULL AND (?4=1
         OR (is_super=0 AND NOT EXISTS(SELECT 1 FROM user_roles WHERE user_id=users.id AND deleted_at IS NULL)))`
    ).bind(password, now, b.user_id ?? '', user.is_super).run();
    return r.meta.changes ? json({ ok: true }) : fail(403, 'امکان تغییر رمز این کاربر را ندارید');
  }

  if (path === '/v1/units') {
    const denied = await need('user.link_unit');
    if (denied) return denied;
    const number = digits(b.number);
    const found = await env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE id IN(?,?) AND deleted_at IS NULL`)
      .bind(b.owner_id ?? '', b.tenant_id ?? '').first<{ n: number }>();
    if (!number || found!.n !== new Set([b.owner_id, b.tenant_id]).size) return fail(400, 'شماره واحد، مالک و ساکن الزامی است');
    await env.DB.prepare(
      `INSERT INTO units(id,number,floor,area,residents,owner_id,tenant_id,ownership_start,contract_start,contract_end,created_at,updated_at)
       VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11)
       ON CONFLICT(number) DO UPDATE SET floor=?3, area=?4, residents=?5, owner_id=?6, tenant_id=?7,
         ownership_start=?8, contract_start=?9, contract_end=?10, updated_at=?11, deleted_at=NULL`
    ).bind(crypto.randomUUID(), number, b.floor ?? null, b.area ?? null, b.residents ?? null, b.owner_id, b.tenant_id,
      b.ownership_start ?? null, b.contract_start ?? null, b.contract_end ?? null, now).run();
    return json({ ok: true });
  }

  if (!user.is_super) return fail(403, 'فقط مدیر ارشد');

  if (path === '/v1/roles' && !b.name) { // list (GET)
    const all = async (sql: string) => (await env.DB.prepare(sql).all<any>()).results;
    const roles = await all(`SELECT id, name FROM roles WHERE deleted_at IS NULL`);
    const perms = await all(`SELECT rp.role_id, p.code FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.deleted_at IS NULL`);
    const users = await all(`SELECT id, first_name || ' ' || last_name AS name FROM users WHERE deleted_at IS NULL ORDER BY last_name`);
    const links = await all(`SELECT user_id, role_id FROM user_roles WHERE deleted_at IS NULL`);
    return json({
      roles: roles.map(r => ({ ...r, permissions: perms.filter(p => p.role_id === r.id).map(p => p.code) })),
      users: users.map(u => ({ ...u, role_ids: links.filter(l => l.user_id === u.id).map(l => l.role_id) })),
    });
  }

  if (path === '/v1/roles') { // permissions = the role's full list; grant and revoke both go through it
    if (!b.name || !Array.isArray(b.permissions)) return fail(400, 'نام و دسترسی‌های نقش الزامی است');
    const id = b.id ?? crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO roles(id,name,created_at,updated_at) VALUES(?1,?2,?3,?3)
        ON CONFLICT(id) DO UPDATE SET name=?2, updated_at=?3`).bind(id, b.name, now),
      env.DB.prepare(`UPDATE role_permissions SET deleted_at=?1, updated_at=?1 WHERE role_id=?2 AND deleted_at IS NULL`).bind(now, id),
      env.DB.prepare(`INSERT INTO role_permissions(id,role_id,permission_id,created_at,updated_at)
        SELECT lower(hex(randomblob(16))), ?1, id, ?3, ?3 FROM permissions WHERE code IN (SELECT value FROM json_each(?2))`)
        .bind(id, JSON.stringify(b.permissions), now),
    ]);
    return json({ id });
  }

  if (path === '/v1/users/roles') { // the user's full list of roles
    if (!b.user_id || !Array.isArray(b.role_ids)) return fail(400, 'کاربر و نقش‌ها الزامی است');
    await env.DB.batch([
      env.DB.prepare(`UPDATE user_roles SET deleted_at=?1, updated_at=?1 WHERE user_id=?2 AND deleted_at IS NULL`).bind(now, b.user_id),
      env.DB.prepare(`INSERT INTO user_roles(id,user_id,role_id,created_at,updated_at)
        SELECT lower(hex(randomblob(16))), ?1, id, ?3, ?3 FROM roles WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?2))`)
        .bind(b.user_id, JSON.stringify(b.role_ids), now),
    ]);
    return json({ ok: true });
  }
  return fail(404, 'یافت نشد');
}
