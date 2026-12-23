-- D1 schema. Money: INTEGER rial (toman is display-only, so switching units never rewrites data).
-- Times: unix ms. Dates: ISO Gregorian text (shown as Jalali in the app).
CREATE TABLE users(id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, password TEXT NOT NULL, token TEXT UNIQUE,
  first_name TEXT NOT NULL, last_name TEXT NOT NULL, gender TEXT CHECK(gender IN('m','f')), is_super INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE units(id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, floor INTEGER, area REAL, residents INTEGER,
  owner_id TEXT NOT NULL REFERENCES users(id), tenant_id TEXT NOT NULL REFERENCES users(id),
  ownership_start TEXT, contract_start TEXT, contract_end TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE roles(id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE permissions(id TEXT PRIMARY KEY, code TEXT UNIQUE, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE role_permissions(id TEXT PRIMARY KEY, role_id TEXT, permission_id TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE user_roles(id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE user_changes(id TEXT PRIMARY KEY, user_id TEXT, changes TEXT, reason TEXT, status TEXT DEFAULT 'pending', created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);

CREATE TABLE charges(id TEXT PRIMARY KEY, fund TEXT CHECK(fund IN('current','owner')), title TEXT, method TEXT CHECK(method IN('fixed','residents','area')),
  amount INTEGER, apply_date TEXT, due_date TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE bills(id TEXT PRIMARY KEY, charge_id TEXT, unit_id TEXT, fund TEXT, amount INTEGER, apply_date TEXT, due_date TEXT,
  created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE payments(id TEXT PRIMARY KEY, unit_id TEXT, user_id TEXT, fund TEXT CHECK(fund IN('current','owner')), bill_id TEXT,
  amount INTEGER CHECK(amount>0), tracking_code TEXT NOT NULL, paid_date TEXT, status TEXT DEFAULT 'pending',
  reviewer_id TEXT, reviewer_role TEXT, reason TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE payment_allocations(id TEXT PRIMARY KEY, payment_id TEXT, bill_id TEXT, amount INTEGER, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE receipts(id TEXT PRIMARY KEY, payment_id TEXT, expense_id TEXT, r2_key TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE expenses(id TEXT PRIMARY KEY, fund TEXT, category TEXT, title TEXT, description TEXT, priority TEXT, amount INTEGER, expense_date TEXT,
  invoice_no TEXT, ticket_id TEXT, creator_id TEXT, status TEXT DEFAULT 'requested', finance_id TEXT, chair_id TEXT, reason TEXT,
  created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);

CREATE TABLE tickets(id TEXT PRIMARY KEY, user_id TEXT, unit_id TEXT, category TEXT, priority TEXT, title TEXT, body TEXT, status TEXT DEFAULT 'open', assigned_role_id TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE announcements(id TEXT PRIMARY KEY, title TEXT, body TEXT, audience TEXT, role_id TEXT, issuer_role TEXT, expires_at INTEGER, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE calendar_events(id TEXT PRIMARY KEY, title TEXT, date TEXT, description TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE board_messages(id TEXT PRIMARY KEY, user_id TEXT, body TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE board_comments(id TEXT PRIMARY KEY, message_id TEXT, user_id TEXT, body TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE board_reactions(id TEXT PRIMARY KEY, target_id TEXT, user_id TEXT, emoji TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE messages(id TEXT PRIMARY KEY, user_id TEXT, sender_id TEXT, kind TEXT, body TEXT, seen_at INTEGER, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE archive(id TEXT PRIMARY KEY, number TEXT UNIQUE, type TEXT CHECK(type IN('RPT','LTR','DOC')), title TEXT, body TEXT, r2_key TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE settings(id TEXT PRIMARY KEY, key TEXT UNIQUE, value TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
CREATE TABLE login_attempts(ip TEXT, minute INTEGER, n INTEGER, PRIMARY KEY(ip,minute));

CREATE INDEX i_bills ON bills(unit_id,fund,due_date);
CREATE INDEX i_alloc ON payment_allocations(bill_id);

-- Only allocations of approved payments count, so cancelling an approval restores the debt.
CREATE VIEW bill_balances AS SELECT b.*, b.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
  JOIN payments p ON p.id=a.payment_id WHERE a.bill_id=b.id AND p.status='approved' AND a.deleted_at IS NULL),0) AS remaining
  FROM bills b WHERE b.deleted_at IS NULL;

-- The 30 permissions of section 16
INSERT INTO permissions(id,code) SELECT value, value FROM json_each('[
"charge.current","charge.owner","payment.approve","payment.reject","payment.cancel","payment.pending","expense.create","expense.finance",
"expense.final","report.finance","report.export","letter.issue","ticket.manage","announcement.create","calendar.manage",
"user.create","user.initial_password","user.reset_password","role.create","role.grant","role.revoke","user.link_unit","user.approve_changes",
"backup.create","sync.run","update.announce","settings.manage","board.delete","archive.view","report.info"]');
