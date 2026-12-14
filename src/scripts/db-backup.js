// Database backup: pg_dump (PostgreSQL ka apna tool) -> backups/agriquick-<tareekh>.dump (custom format, compressed).
// Chalao: npm run db:backup     Restore: pg_restore --clean --if-exists -d <db> backups/<file>.dump
//   BACKUP_DIR (default ./backups), BACKUP_KEEP (kitni purani rakhni, default 14), PG_DUMP (pg_dump ka raasta)
// Password .env se (PGPASSWORD env mein, command line par nahi - process list mein na dikhe).
import "dotenv/config";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.env.BACKUP_DIR || "backups");
const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const file = path.join(dir, `agriquick-${stamp}.dump`);

const args = ["-h", process.env.DB_HOST || "localhost", "-p", String(process.env.DB_PORT || 5432), "-U", process.env.DB_USER, "-d", process.env.DB_NAME, "-F", "c", "-f", file];
const child = spawn(process.env.PG_DUMP || "pg_dump", args, { env: { ...process.env, PGPASSWORD: process.env.DB_PASSWORD || "" }, stdio: ["ignore", "inherit", "inherit"] });

child.on("error", (err) => {
  console.error(`pg_dump nahi chala (${err.message}). PostgreSQL client tools install karein ya PG_DUMP mein raasta dein.`);
  process.exit(1);
});
child.on("exit", (code) => {
  if (code !== 0) {
    console.error(`Backup fail (exit ${code})`);
    fs.rmSync(file, { force: true });
    process.exit(code || 1);
  }
  const size = fs.statSync(file).size;
  console.log(`Backup ready: ${file} (${(size / 1024 / 1024).toFixed(2)} MB)`);
  // Purane backup hatao (sirf BACKUP_KEEP naye rakho)
  const old = fs.readdirSync(dir).filter((f) => /^agriquick-.*\.dump$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  if (old.length) console.log(`${old.length} purane backup hataye`);
});
