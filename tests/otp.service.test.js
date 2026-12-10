// Chalao: npm test   (asli database use hota hai, test data khud saaf hota hai)
import "dotenv/config";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import sequelize from "../src/config/db.js";
import { OtpCode } from "../src/modules/authentication/models/index.js";
import { createOtp, verifyOtp } from "../src/modules/authentication/services/otp.service.js";

const identifier = "otp-test@agriquick.test";
const channel = "email";
const cleanup = () => OtpCode.destroy({ where: { identifier } });

beforeEach(cleanup);
after(async () => {
  await cleanup();
  await sequelize.close();
});

test("OTP 6 digit ka hai aur DB mein plain text nahi hai", async () => {
  const { code } = await createOtp({ identifier, channel });
  assert.match(code, /^\d{6}$/);

  const row = await OtpCode.findOne({ where: { identifier } });
  assert.notEqual(row.codeHash, code);
  assert.ok(!row.codeHash.includes(code));
});

test("sahi OTP verify hota hai, aur dobara use nahi hota", async () => {
  const { code } = await createOtp({ identifier, channel });
  assert.equal(await verifyOtp({ identifier, channel, code }), true);
  await assert.rejects(verifyOtp({ identifier, channel, code }), { statusCode: 400 });
});

test("galat OTP par attempts ginte hain aur limit par band", async () => {
  const { code } = await createOtp({ identifier, channel });
  const wrong = code === "000000" ? "111111" : "000000";

  for (let i = 0; i < 4; i++) {
    await assert.rejects(verifyOtp({ identifier, channel, code: wrong }), { statusCode: 400 });
  }
  // 5vi galat koshish -> band
  await assert.rejects(verifyOtp({ identifier, channel, code: wrong }), { statusCode: 429 });
  // ab sahi code bhi kaam nahi karega
  await assert.rejects(verifyOtp({ identifier, channel, code }));
});

test("expire hua OTP kaam nahi karta", async () => {
  const { code } = await createOtp({ identifier, channel });
  await OtpCode.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { identifier } });
  await assert.rejects(verifyOtp({ identifier, channel, code }), { statusCode: 400 });
});

test("cooldown se pehle resend nahi hota", async () => {
  await createOtp({ identifier, channel });
  await assert.rejects(createOtp({ identifier, channel }), { statusCode: 429 });
});

test("naya OTP aane par purana radd ho jata hai", async () => {
  const first = await createOtp({ identifier, channel });
  // cooldown nikal gaya maan lo
  await sequelize.query("update otp_codes set created_at = now() - interval '2 minutes' where identifier = :identifier", {
    replacements: { identifier },
  });
  const second = await createOtp({ identifier, channel });

  if (first.code !== second.code) {
    await assert.rejects(verifyOtp({ identifier, channel, code: first.code }));
  }
  assert.equal(await verifyOtp({ identifier, channel, code: second.code }), true);
});

test("ek ghante mein max sends ki limit", async () => {
  // 5 purane sends (cooldown ke bahar, par pichhle ghante mein)
  for (let i = 0; i < 5; i++) {
    await OtpCode.create({
      identifier,
      channel,
      codeHash: "x",
      expiresAt: new Date(),
      consumedAt: new Date(),
    });
  }
  await sequelize.query("update otp_codes set created_at = now() - interval '10 minutes' where identifier = :identifier", {
    replacements: { identifier },
  });
  await assert.rejects(createOtp({ identifier, channel }), { statusCode: 429 });
});
