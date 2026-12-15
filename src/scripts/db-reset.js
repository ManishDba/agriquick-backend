// Database reset: saara business / test data hatao, sirf system ka dhaancha + 4 protected demo accounts bachao.
//
//   npm run db:reset                      -> SIRF summary (kya hatega, kya bachega). Kuch delete nahi.
//   npm run db:reset -- --execute         -> pehle backup (npm run db:backup), phir ek transaction mein delete
//   ... --purge-audit                     -> audit log bhi saaf (warna bacha rehta hai)
//   ... --backup-file=<path>              -> taaza backup pehle se liya ho to (file honi chahiye)
// Production (NODE_ENV=production) mein tabhi chalega jab --production-db=<DB_NAME> bilkul sahi likha ho.
//
// Bachta hai: roles, permissions, role_permissions, app_settings (theme / modules), notification_templates,
//   global OTP settings, protected accounts (users) + unki pasand (notification_preferences, dashboard_layouts).
// Hatta hai: baaki har table ki saari rows (shops, products, categories, brands, suppliers, stock, orders,
//   bills, payments, khata, delivery, notifications, reviews, offers, complaints, cart...), baaki users.
// Nayi table aaye to apne aap "hatne" mein aati hai (summary mein dikhti hai) - system table ho to PRESERVE mein jodo.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { QueryTypes } from "sequelize";
import sequelize from "../config/db.js";
import { DEMO_USERS } from "../modules/authentication/config/demoUsers.js";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

const EXECUTE = flag("execute");
const PURGE_AUDIT = flag("purge-audit");

/** Poori table bachti hai (system / config) */
const PRESERVE = new Set(["roles", "permissions", "role_permissions", "app_settings", "notification_templates", "otp_settings", "notification_preferences", "dashboard_layouts"]);
/** Khaas niyam (neeche alag se) */
const SPECIAL = new Set(["users", "shops", "audit_logs"]);
const PROTECTED_EMAILS = DEMO_USERS.map((d) => d.email.toLowerCase());

const q = (sql, opts = {}) => sequelize.query(sql, { type: QueryTypes.SELECT, ...opts });
const quote = (t) => `"${t.replace(/"/g, '""')}"`;

const guardProduction = () => {
  if (process.env.NODE_ENV !== "production") return;
  if (option("production-db") !== process.env.DB_NAME) {
    console.error(`PRODUCTION database (${process.env.DB_NAME}). Reset tabhi chalega jab --production-db=<DB_NAME> bilkul sahi diya ho. Kuch nahi badla.`);
    process.exit(1);
  }
};

/** Saari tables + unke FK (sirf public schema) */
const loadSchema = async () => {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).map((r) => r.t);
  const fks = await q(`
    SELECT tc.table_name AS src, kcu.column_name AS col, ccu.table_name AS dst, c.is_nullable AS nullable
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    JOIN information_schema.columns c ON c.table_schema = tc.table_schema AND c.table_name = tc.table_name AND c.column_name = kcu.column_name
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`);
  return { tables, fks };
};

/** Bachche (jo doosre ko refer karte hain) pehle: delete ka sahi kram */
const deleteOrder = (targets, fks) => {
  const set = new Set(targets);
  const deps = new Map(targets.map((t) => [t, new Set()])); // t -> jo tables t ko refer karti hain (pehle hatni chahiye)
  for (const fk of fks) if (set.has(fk.src) && set.has(fk.dst) && fk.src !== fk.dst) deps.get(fk.dst).add(fk.src);
  const out = [];
  const seen = new Set();
  const visit = (t, stack = new Set()) => {
    if (seen.has(t)) return;
    if (stack.has(t)) return; // chakkar: self/ghoomta FK - pehle NULL karke sambhalte hain
    stack.add(t);
    for (const child of deps.get(t)) visit(child, stack);
    stack.delete(t);
    seen.add(t);
    out.push(t);
  };
  for (const t of targets) visit(t);
  return out; // bachche pehle
};

const count = async (table, where = "", replacements = {}, transaction) => (await q(`SELECT COUNT(*)::int AS n FROM ${quote(table)} ${where}`, { replacements, transaction }))[0].n;

const protectedAccounts = async (transaction) =>
  q(`SELECT u.id, u.email, u.status, r.key AS role, u.shop_id AS "shopId" FROM users u JOIN roles r ON r.id = u.role_id WHERE lower(u.email) IN (:emails) ORDER BY u.id`, { replacements: { emails: PROTECTED_EMAILS }, transaction });

const summary = async ({ tables, fks }) => {
  const clear = tables.filter((t) => !PRESERVE.has(t) && !SPECIAL.has(t));
  const rows = [];
  for (const t of clear) rows.push({ table: t, action: "delete all", rows: await count(t) });
  rows.push({ table: "shops", action: "delete all", rows: await count("shops") });
  rows.push({ table: "users", action: "delete (except 4 protected)", rows: await count("users", "WHERE lower(email) NOT IN (:emails) OR email IS NULL", { emails: PROTECTED_EMAILS }) });
  rows.push({ table: "audit_logs", action: PURGE_AUDIT ? "delete all (--purge-audit)" : "keep", rows: await count("audit_logs") });
  const kept = [];
  for (const t of tables.filter((x) => PRESERVE.has(x))) kept.push({ table: t, rows: await count(t) });
  return { clear: deleteOrder(clear, fks), rows, kept };
};

const backupFirst = () => {
  const given = option("backup-file");
  if (given) {
    if (!fs.existsSync(given)) throw new Error(`Backup file nahi mili: ${given}`);
    console.log(`Backup (diya gaya): ${given}`);
    return given;
  }
  console.log("Backup le rahe hain (npm run db:backup)...");
  const res = spawnSync(process.execPath, ["src/scripts/db-backup.js"], { stdio: "inherit", env: process.env });
  if (res.status !== 0) throw new Error("Backup fail - reset nahi kiya. (pg_dump PATH par ho ya .env mein PG_DUMP)");
  return "backups/ (sabse naya)";
};

const run = async () => {
  guardProduction();
  const schema = await loadSchema();
  const accounts = await protectedAccounts();
  const plan = await summary(schema);

  console.log(`\nDatabase: ${process.env.DB_NAME} @ ${process.env.DB_HOST || "localhost"}  (NODE_ENV=${process.env.NODE_ENV || "development"})`);
  console.log("\n--- Bachenge: protected accounts ---");
  console.table(accounts.map((a) => ({ id: a.id, email: a.email, role: a.role, status: a.status })));
  console.log("--- Bachengi: system tables ---");
  console.table(plan.kept);
  console.log("--- Hatega ---");
  console.table(plan.rows.filter((r) => r.rows > 0 || r.action !== "delete all"));
  console.log(`Khaali tables (kuch nahi hatega): ${plan.rows.filter((r) => r.rows === 0 && r.action === "delete all").map((r) => r.table).join(", ") || "-"}`);

  const missing = PROTECTED_EMAILS.filter((e) => !accounts.some((a) => a.email.toLowerCase() === e));
  if (missing.length) throw new Error(`Protected account nahi mile: ${missing.join(", ")} - reset roka (pehle npm run db:seed-demo)`);
  const wrongRole = DEMO_USERS.filter((d) => accounts.find((a) => a.email.toLowerCase() === d.email)?.role !== d.roleKey);
  if (wrongRole.length) throw new Error(`Protected account ka role galat: ${wrongRole.map((d) => d.email).join(", ")} - reset roka`);

  if (!EXECUTE) {
    console.log("\nYe sirf summary thi (dry run). Kuch delete nahi hua. Chalane ke liye: npm run db:reset -- --execute" + (PURGE_AUDIT ? " --purge-audit" : ""));
    return;
  }

  const backup = backupFirst();
  const nullable = schema.fks.filter((fk) => fk.src === fk.dst && fk.nullable === "YES"); // self FK (category parent, refund_of...)

  const result = await sequelize.transaction(async (transaction) => {
    const opts = { transaction, type: QueryTypes.RAW };
    const deleted = {};
    // Self FK pehle NULL (ek table ke andar kram ki dikkat na ho)
    for (const fk of nullable) if (plan.clear.includes(fk.src) || fk.src === "shops") await sequelize.query(`UPDATE ${quote(fk.src)} SET ${quote(fk.col)} = NULL WHERE ${quote(fk.col)} IS NOT NULL`, opts);
    for (const t of plan.clear) {
      deleted[t] = await count(t, "", {}, transaction);
      await sequelize.query(`DELETE FROM ${quote(t)}`, opts);
    }
    // Shop / baaki users ke peeche bache config: shop wali OTP settings (cascade), deleted users ki pasand (cascade)
    deleted.users = await count("users", "WHERE lower(email) NOT IN (:emails) OR email IS NULL", { emails: PROTECTED_EMAILS }, transaction);
    await sequelize.query(`DELETE FROM users WHERE lower(email) NOT IN (:emails) OR email IS NULL`, { ...opts, replacements: { emails: PROTECTED_EMAILS } });
    deleted.shops = await count("shops", "", {}, transaction);
    await sequelize.query(`DELETE FROM shops`, opts); // protected users ka shop_id -> NULL (FK SET NULL)
    if (PURGE_AUDIT) {
      deleted.audit_logs = await count("audit_logs", "", {}, transaction);
      await sequelize.query(`SET LOCAL agriquick.audit_purge = 'on'`, opts);
      await sequelize.query(`DELETE FROM audit_logs`, opts);
    }
    // Reset khud darj (kaun-sa data kab saaf hua)
    await sequelize.query(
      `INSERT INTO audit_logs (action, module, operation, summary, new_values, created_at) VALUES ('DELETE', 'platform', 'database_reset', :summary, :values::jsonb, NOW())`,
      { ...opts, replacements: { summary: `Database reset: business data deleted, ${PROTECTED_EMAILS.length} protected accounts kept`, values: JSON.stringify({ deleted, backup }) } }
    );
    // Bachche accounts phir bhi sahi hain? Warna poora reset wapas (rollback)
    const after = await protectedAccounts(transaction);
    if (after.length !== PROTECTED_EMAILS.length) throw new Error("Protected account gayab ho jaata - reset wapas liya (rollback)");
    return { deleted, after };
  });

  console.log("\n--- Reset ho gaya (ek transaction) ---");
  console.table(Object.entries(result.deleted).filter(([, n]) => n > 0).map(([table, rows]) => ({ table, deleted: rows })));
  console.table(result.after.map((a) => ({ id: a.id, email: a.email, role: a.role, shopId: a.shopId })));
  console.log(`Backup: ${backup}`);
  console.log("Note: .env DEFAULT_SHOP_ID purani shop ki id ho sakti hai - nayi shop banne par update karein.");
};

try {
  await run();
} catch (err) {
  console.error(`\nReset fail: ${err.message}`);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
