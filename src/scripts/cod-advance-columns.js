// COD advance: do nayi columns (default 0). Purana data / purana code waise hi chalta hai; dobara chalana safe.
//   Local: node --env-file=.env src/scripts/cod-advance-columns.js
//   Live:  node --env-file=.env.live-db.local src/scripts/cod-advance-columns.js --live   (pehle backup)
import sequelize from "../config/db.js";

if (process.env.DB_HOST !== "localhost" && !process.argv.includes("--live")) {
  console.error("Ye local database nahi hai: backup ke baad --live ke saath chalao");
  process.exit(1);
}
try {
  await sequelize.transaction(async (transaction) => {
    await sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction }); // live par lamba intezaar nahi
    await sequelize.query("ALTER TABLE shop_payment_settings ADD COLUMN IF NOT EXISTS cod_advance_percent SMALLINT NOT NULL DEFAULT 0", { transaction });
    await sequelize.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS advance_amount NUMERIC(14,2) NOT NULL DEFAULT 0", { transaction });
  });
  console.log("Taiyar:", process.env.DB_HOST);
} finally {
  await sequelize.close();
}
