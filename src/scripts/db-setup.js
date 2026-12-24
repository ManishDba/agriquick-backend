// Database tables banata hai aur default data (roles, permissions, shop,
// super admin) daalta hai. Chalao:  npm run db:setup
// Baar-baar chalana safe hai.

import "dotenv/config";
import sequelize from "../config/db.js";
import modules from "../modules/index.js"; // saare modules -> saare models register
import { Shop } from "../modules/shops/index.js";
import {
  seedRolesAndPermissions,
  seedSuperAdmin,
} from "../modules/authentication/services/rbacSeed.service.js";

// Production: schema badalne se pehle backup zaroori (npm run db:backup) - bina --confirm ke nahi chalega
if (process.env.NODE_ENV === "production" && !process.argv.includes("--confirm")) {
  console.error("Production database: pehle backup lo (npm run db:backup), phir chalao: npm run db:setup -- --confirm");
  process.exit(1);
}

try {
  console.log(`Modules: ${modules.map((m) => m.name).join(", ")}`);

  // alter: true -> naye columns/tables jodta hai, data nahi mitata
  await sequelize.sync({ alter: true });
  // alter foreign key wale column ka NOT NULL nahi hataata. Counter (POS) bill bina app account wale grahak ka bhi hota hai.
  // Dobara chalane par kuch nahi badalta; purani rows waisi hi.
  for (const table of ["orders", "payments", "invoices"]) await sequelize.query(`ALTER TABLE ${table} ALTER COLUMN customer_id DROP NOT NULL`);
  console.log("Tables ready");

  // Purani upload ki hui tasveeren (bina alt text / license): product ka naam + kisne daali
  const [, fixed] = await sequelize.query(`
    UPDATE product_images AS pi
       SET alt_text = COALESCE(pi.alt_text, p.name),
           license = COALESCE(pi.license, CASE WHEN p.shop_id IS NULL THEN 'Uploaded by platform admin' ELSE 'Uploaded by shop' END)
      FROM products AS p
     WHERE pi.product_id = p.id AND (pi.alt_text IS NULL OR pi.license IS NULL)`);
  if (fixed?.rowCount) console.log(`Tasveeron ki jaankari bhari: ${fixed.rowCount}`);

  // Supabase: "public" schema apne aap Data API (anon / authenticated key) par khula hota hai.
  // Hamara app sirf backend se DB chhoota hai -> un roles ki pahunch band + har table par RLS (owner = app, uspar asar nahi).
  const [[supabase]] = await sequelize.query("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AS yes");
  if (supabase?.yes) {
    await sequelize.query(`
      DO $$
      DECLARE t record;
      BEGIN
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
        REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
        FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user LOOP
          EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
        END LOOP;
      END $$;`);
    console.log("Supabase: Data API (anon/authenticated) se tables band, RLS chalu");
  }

  await seedRolesAndPermissions();
  console.log("Roles & permissions ready");

  // Default shop sirf bilkul naye database mein (koi shop na ho). Chal rahe app mein nayi shop nahi banti.
  if ((await Shop.count()) === 0) {
    const shop = await Shop.create({ name: "AgriQuick", slug: "agriquick" });
    console.log(`Default shop banai: id ${shop.id}`);
  } else console.log("Shops pehle se hain - default shop nahi banai");

  const adminEmail = process.env.SUPER_ADMIN_EMAIL;
  if (adminEmail) {
    const { created } = await seedSuperAdmin(adminEmail);
    console.log(`Super admin ${created ? "created" : "already exists"}`);
  } else {
    console.log("SUPER_ADMIN_EMAIL .env mein nahi hai, super admin nahi banaya");
  }

  await sequelize.close();
  console.log("Done");
} catch (error) {
  console.error("Setup failed:", error);
  await sequelize.close();
  process.exit(1);
}
