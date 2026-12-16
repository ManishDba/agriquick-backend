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
  console.log("Tables ready");

  // Purani upload ki hui tasveeren (bina alt text / license): product ka naam + kisne daali
  const [, fixed] = await sequelize.query(`
    UPDATE product_images AS pi
       SET alt_text = COALESCE(pi.alt_text, p.name),
           license = COALESCE(pi.license, CASE WHEN p.shop_id IS NULL THEN 'Uploaded by platform admin' ELSE 'Uploaded by shop' END)
      FROM products AS p
     WHERE pi.product_id = p.id AND (pi.alt_text IS NULL OR pi.license IS NULL)`);
  if (fixed?.rowCount) console.log(`Tasveeron ki jaankari bhari: ${fixed.rowCount}`);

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
