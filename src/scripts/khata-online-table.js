// Khata ka online payment: nayi khaali table + khata entry ka tareeka "ONLINE". Purana data nahi badalta; dobara chalana safe.
//   Local: node --env-file=.env src/scripts/khata-online-table.js
//   Live:  node --env-file=.env.live-db.local src/scripts/khata-online-table.js --live   (pehle backup)
import sequelize from "../config/db.js";
import { KhataOnlinePayment } from "../modules/khata/models/index.js";

if (process.env.DB_HOST !== "localhost" && !process.argv.includes("--live")) {
  console.error("Ye local database nahi hai: backup ke baad --live ke saath chalao");
  process.exit(1);
}
try {
  await sequelize.query(`ALTER TYPE "enum_khata_entries_method" ADD VALUE IF NOT EXISTS 'ONLINE'`);
  await KhataOnlinePayment.sync(); // CREATE TABLE IF NOT EXISTS (alter nahi)
  // Supabase: Data API se band (db-setup jaisa)
  const [[supabase]] = await sequelize.query("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AS yes");
  if (supabase.yes) {
    await sequelize.query("REVOKE ALL ON TABLE khata_online_payments FROM anon, authenticated");
    await sequelize.query("REVOKE ALL ON SEQUENCE khata_online_payments_id_seq FROM anon, authenticated");
    await sequelize.query("ALTER TABLE khata_online_payments ENABLE ROW LEVEL SECURITY");
  }
  console.log("Taiyar:", process.env.DB_HOST, "- rows", await KhataOnlinePayment.count());
} finally {
  await sequelize.close();
}
