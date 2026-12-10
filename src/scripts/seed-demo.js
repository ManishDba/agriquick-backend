// Development ke demo accounts (har role ka ek) banata hai.  Chalao:  npm run db:seed-demo
// Baar-baar chalana safe: jo account bigad gaya (role badla, block hua) wo wapas theek ho jata hai.
// Production mein nahi chalta.

import "dotenv/config";
import { Op } from "sequelize";
import sequelize from "../config/db.js";
import "../modules/index.js"; // saare models register
import { Shop } from "../modules/shops/index.js";
import { User, Role } from "../modules/authentication/models/index.js";
import { DEMO_SHOPS, DEMO_USERS } from "../modules/authentication/config/demoUsers.js";

if (process.env.NODE_ENV === "production") {
  console.error("Production mein demo accounts nahi banaye jaate.");
  process.exit(1);
}

try {
  const shops = {};
  for (const [ref, { slug, name }] of Object.entries(DEMO_SHOPS)) {
    const [shop] = await Shop.findOrCreate({ where: { slug }, defaults: { name } });
    shops[ref] = shop;
  }

  for (const demo of DEMO_USERS) {
    const role = await Role.findOne({ where: { key: demo.roleKey } });
    if (!role) throw new Error(`Role ${demo.roleKey} nahi mila. Pehle: npm run db:setup`);
    const values = { name: demo.name, roleId: role.id, shopId: demo.shop ? shops[demo.shop].id : null, status: "active" };

    const [user, created] = await User.findOrCreate({ where: { email: demo.email }, defaults: values });
    if (!created) await user.update(values);
    console.log(`${created ? "banaya " : "theek kiya"}  ${demo.roleKey.padEnd(17)} ${demo.email}  (${demo.shop ? shops[demo.shop].name : "sab shops"})`);
  }

  // List mein nahi hain wo purane demo accounts hatao (sirf @agriquick.local)
  const removed = await User.destroy({
    where: { email: { [Op.like]: "%@agriquick.local", [Op.notIn]: DEMO_USERS.map((d) => d.email) } },
  });
  if (removed) console.log(`hataye   ${removed} purane demo account`);

  console.log("\nLogin page par 'Quick login' se kholo (.env mein DEV_LOGIN=true chahiye).");
  await sequelize.close();
} catch (error) {
  console.error("Demo seed failed:", error.message);
  await sequelize.close();
  process.exit(1);
}
