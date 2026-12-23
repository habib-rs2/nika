import { can, type Env } from './index';

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (status: number, message: string) => json({ error: message }, status);
const EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🙏', '👎'];

export async function communityList(env: Env, user: any, path: string) {
  const all = async (sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).all()).results;
  if (path === '/v1/calendar')
    return json({ events: await all(`SELECT id,title,date,description FROM calendar_events WHERE deleted_at IS NULL ORDER BY date`) });
  if (path === '/v1/announcements')
    return json({ announcements: await all(
      `SELECT * FROM announcements a WHERE deleted_at IS NULL AND (expires_at IS NULL OR expires_at>?1) AND (audience='all'
         OR (audience='tenants' AND EXISTS(SELECT 1 FROM units WHERE tenant_id=?2 AND deleted_at IS NULL))
         OR (audience='owners' AND EXISTS(SELECT 1 FROM units WHERE owner_id=?2 AND deleted_at IS NULL))
         OR (audience='role' AND role_id IN (SELECT role_id FROM user_roles WHERE user_id=?2 AND deleted_at IS NULL)))
       ORDER BY created_at DESC LIMIT 50`, Date.now(), user.id) });

  const name = `u.first_name || ' ' || u.last_name AS name`;
  const messages = await all(`SELECT m.id, m.body, m.created_at, ${name} FROM board_messages m JOIN users u ON u.id=m.user_id
    WHERE m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 50`);
  const ids = JSON.stringify(messages.map((m: any) => m.id));
  const comments = await all(`SELECT c.id, c.message_id, c.body, c.created_at, ${name} FROM board_comments c JOIN users u ON u.id=c.user_id
    WHERE c.deleted_at IS NULL AND c.message_id IN (SELECT value FROM json_each(?)) ORDER BY c.created_at`, ids);
  const targets = JSON.stringify([...messages, ...comments].map((x: any) => x.id));
  const reactions = await all(`SELECT target_id, emoji, COUNT(*) AS n, MAX(user_id=?1) AS mine FROM board_reactions
    WHERE deleted_at IS NULL AND target_id IN (SELECT value FROM json_each(?2)) GROUP BY target_id, emoji`, user.id, targets);
  return json({ messages, comments, reactions });
}

export async function community(env: Env, user: any, path: string, b: any) {
  const now = Date.now(), id = b.id ?? crypto.randomUUID();
  const run = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).run();
  const post = (body: string) => run(
    `INSERT INTO board_messages(id,user_id,body,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
    id, user.id, body, now, now);

  if (path === '/v1/announcements') {
    if (!(await can(env, user, 'announcement.create'))) return fail(403, 'دسترسی ندارید');
    if (!b.title || !b.body || !['all', 'tenants', 'owners', 'role'].includes(b.audience) || (b.audience === 'role' && !b.role_id))
      return fail(400, 'اطلاعیه کامل نیست');
    await run(
      `INSERT INTO announcements(id,title,body,audience,role_id,issuer_role,expires_at,created_at,updated_at)
       VALUES(?1,?2,?3,?4,?5,CASE WHEN ?6 THEN 'مدیر ارشد' ELSE (SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id
         WHERE ur.user_id=?7 AND ur.deleted_at IS NULL LIMIT 1) END,?8,?9,?9) ON CONFLICT(id) DO NOTHING`,
      id, b.title, b.body, b.audience, b.role_id ?? null, user.is_super, user.id, b.expires_at ?? null, now);
    return json({ id }, 201);
  }
  if (path === '/v1/calendar') {
    if (!(await can(env, user, 'calendar.manage'))) return fail(403, 'دسترسی ندارید');
    if (!b.title || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) return fail(400, 'عنوان و تاریخ الزامی است');
    await run(`INSERT INTO calendar_events(id,title,date,description,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?5)
      ON CONFLICT(id) DO UPDATE SET title=?2, date=?3, description=?4, updated_at=?5`, id, b.title, b.date, b.description ?? '', now);
    return json({ id });
  }

  if (path === '/v1/board/delete') {
    if (!user.is_super) return fail(403, 'فقط مدیر ارشد');
    await run(`UPDATE board_messages SET deleted_at=?1, updated_at=?1 WHERE id=?2`, now, b.id ?? '');
    return json({ ok: true });
  }
  if (path === '/v1/board/react') { // same emoji again removes it; a different one replaces it
    if (!EMOJI.includes(b.emoji) || !b.target_id) return fail(400, 'ری‌اکشن نامعتبر');
    await run(
      `INSERT INTO board_reactions(id,target_id,user_id,emoji,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?5)
       ON CONFLICT(id) DO UPDATE SET deleted_at=CASE WHEN emoji=?4 AND deleted_at IS NULL THEN ?5 END, emoji=?4, updated_at=?5`,
      `${b.target_id}:${user.id}`, b.target_id, user.id, b.emoji, now);
    return json({ ok: true });
  }

  const text = String(b.body ?? '').trim();
  if (!text || text.length > 2000) return fail(400, 'متن پیام خالی یا بیش از حد بلند است');
  if (path === '/v1/board') { await post(text); return json({ id }, 201); }
  if (path === '/v1/board/comments') {
    const r = await run(
      `INSERT INTO board_comments(id,message_id,user_id,body,created_at,updated_at)
       SELECT ?1, id, ?2, ?3, ?4, ?4 FROM board_messages WHERE id=?5 AND deleted_at IS NULL ON CONFLICT(id) DO NOTHING`,
      id, user.id, text, now, b.message_id ?? '');
    return r.meta.changes ? json({ id }, 201) : fail(404, 'پیام یافت نشد');
  }
  if (path === '/v1/messages/managers') {
    await run(
      `INSERT INTO messages(id,user_id,sender_id,kind,body,created_at,updated_at)
       SELECT ?1 || ':' || id, id, ?2, 'to_managers', ?3, ?4, ?4 FROM users m WHERE deleted_at IS NULL
         AND (is_super=1 OR EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=m.id AND r.deleted_at IS NULL))
       ON CONFLICT(id) DO NOTHING`, id, user.id, text, now);
    if (b.show_on_board) await post(text);
    return json({ id }, 201);
  }
  return fail(404, 'یافت نشد');
}
