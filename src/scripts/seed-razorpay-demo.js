// Razorpay verification ka demo CUSTOMER (DEMO_USER_EMAIL) banata / theek karta hai.
//   Local:       npm run db:seed-razorpay-demo
//   Production:  npm run db:seed-razorpay-demo:prod   (.env.production.local se)
// Baar-baar chalana safe: duplicate nahi banta; account CUSTOMER + active wapas ho jata hai.
// Agar ye email pehle se kisi admin / staff ka hai to kuch nahi badalta (galti se admin ka role na chhine).
// OTP yahan set nahi hota: login ke waqt backend .env ka DEMO_USER_OTP hi chalta hai.

import "dotenv/config";
import sequelize from "../config/db.js";
import "../modules/index.js"; // saare models register
import { User, Role } from "../modules/authentication/models/index.js";
import { ROLE_KEYS } from "../modules/authentication/config/rbac.defaults.js";
import { authConfig } from "../modules/authentication/config/auth.config.js";

const NAME = "Razorpay Demo Customer";

const fail = async (message) => {
  console.error(message);
  await sequelize.close();
  process.exit(1);
};

const email = authConfig.demoLogin.email;
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) await fail("DEMO_USER_EMAIL .env mein sahi email nahi hai.");

try {
  const role = await Role.findOne({ where: { key: ROLE_KEYS.CUSTOMER } });
  if (!role) await fail(`Role ${ROLE_KEYS.CUSTOMER} nahi mila. Pehle: npm run db:setup`);

  const [user, created] = await User.findOrCreate({
    where: { email },
    defaults: { name: NAME, roleId: role.id, shopId: null, status: "active" },
  });

  if (!created) {
    if (user.roleId !== role.id) {
      const current = await Role.findByPk(user.roleId, { attributes: ["key"] });
      await fail(
        `${email} pehle se ${current?.key || user.roleId} role ka account hai - badla nahi.\n` +
          "Demo ke liye koi doosra DEMO_USER_EMAIL rakho (demo login CUSTOMER ke alawa kisi role par kaam nahi karta)."
      );
    }
    const changes = {};
    if (user.status !== "active") changes.status = "active";
    if (!user.name) changes.name = NAME;
    if (Object.keys(changes).length) await user.update(changes);
  }

  console.log(`${created ? "banaya   " : "pehle se  "} CUSTOMER  ${email}  (id ${user.id})`);
  const state = authConfig.demoLogin.misconfigured
    ? "GALAT CONFIG (DEMO_USER_OTP 6 ank ka chahiye) - band"
    : authConfig.demoLogin.enabled ? "CHALU" : "BAND (DEMO_LOGIN_ENABLED=true karo)";
  console.log(`Demo login is .env ke hisaab se: ${state}`);
  await sequelize.close();
} catch (error) {
  await fail(`Razorpay demo seed failed: ${error.message}`);
}
