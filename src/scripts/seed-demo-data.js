// Poore app ka DEMO data (sirf development): har role ka flow ek baar mein samajhne ke liye.  npm run db:seed-demo-data
//
// Sab kuch "DEMO" likha hua, alag demo shop mein - asli shops / asli catalog ke daam, GST ya stock nahi chhoota.
// Data asli APIs se banta hai (jaise user banata): stock, bill, khata, delivery OTP sab ek doosre se sahi jude.
//   demo shop  : "AgriQuick Demo Shop (DEMO)" - 4 demo accounts isi se jude (id = DEFAULT_SHOP_ID agar khaali ho)
//   products   : demo shop ke apne "(DEMO)" products (sample daam + GST) + 3 asli catalog products shop mein jode
//                (demo daam; GST Super Admin tay kare tab tak "GST tay nahi" ka flow dikhta hai)
//   supplier, purchase (maal aaya + aadha bhugtan), stock alert, customers + pate, 6 orders har haalat mein
//   (pending, cancel, pickup, delivery OTP se pahuncha, raste mein), payments (cash / UPI / udhar), khata,
//   reviews + jawab, offers, shikayat, ghoshna, kharche, cart + wishlist. Suchnayein apne aap ban jaati hain.
// Dobara chalana safe: demo shop mein orders pehle se hon to kuch nahi karta. Saaf karna: npm run db:reset -- --execute
import "dotenv/config";
import { spawn } from "node:child_process";
import sequelize from "../config/db.js";
import "../modules/index.js";
import { Shop } from "../modules/shops/index.js";
import { User, Role } from "../modules/authentication/models/index.js";
import { createOtp } from "../modules/authentication/services/otp.service.js";
import { Category } from "../modules/categories/index.js";
import { Product } from "../modules/products/index.js";
import { DEMO_SHOPS, DEMO_USERS } from "../modules/authentication/config/demoUsers.js";

if (process.env.NODE_ENV === "production") {
  console.error("Production mein demo data nahi daala jaata.");
  process.exit(1);
}

const PORT = 5062;
const BASE = `http://localhost:${PORT}/api`;
const DEMO_NOTE = "Demo product for learning the app. Not a real product listing - price and stock are sample values.";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const today = () => new Date().toISOString().slice(0, 10);
const daysFromNow = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let seq = 0;
const rid = () => `demo-${Date.now()}-${++seq}`;

const step = (msg) => console.log(`  ✓ ${msg}`);

// ---------- server (asli API) ----------
const startServer = () =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["src/server.js"], {
      env: { ...process.env, PORT: String(PORT), NOTIFY_CONSOLE_QUIET: "true", STORAGE_DRIVER: "local", LOG_REQUESTS: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stderr.on("data", (d) => (log += d));
    const timer = setTimeout(() => reject(new Error(`server start nahi hua\n${log}`)), 30_000);
    child.stdout.on("data", (d) => {
      if (d.toString().includes("Server running")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.on("exit", (code) => reject(new Error(`server band (${code})\n${log}`)));
  });

const request = async (cookie, method, path, body) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${data.code || ""} ${JSON.stringify(data.errors || data.message || "")}`);
  return data;
};

const multipart = async (cookie, path, fields, files = {}) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  for (const [k, buf] of Object.entries(files)) form.append(k, new Blob([buf], { type: "image/png" }), `${k}.png`);
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie }, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`POST ${path} -> ${res.status} ${data.code || ""} ${JSON.stringify(data.errors || data.message || "")}`);
  return data;
};

/** Asli OTP (DB mein hash) + asli verify API -> session cookie */
const login = async (email) => {
  const { code } = await createOtp({ identifier: email, channel: "email" });
  const res = await fetch(`${BASE}/auth/otp/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: email, code }) });
  if (!res.ok) throw new Error(`login ${email} -> ${res.status} ${(await res.json().catch(() => ({}))).code || ""}`);
  const cookie = res.headers.get("set-cookie").split(";")[0];
  return {
    get: (p) => request(cookie, "GET", p),
    post: (p, b) => request(cookie, "POST", p, b ?? {}),
    put: (p, b) => request(cookie, "PUT", p, b ?? {}),
    patch: (p, b) => request(cookie, "PATCH", p, b ?? {}),
    form: (p, f, files) => multipart(cookie, p, f, files),
  };
};

// ---------- DB tayyari: demo shop + accounts ----------
const DEMO_CUSTOMERS = [
  { email: "ramesh.patil@demo.agriquick.local", name: "Ramesh Patil (Demo)", phone: "+919000000101" },
  { email: "sunita.jadhav@demo.agriquick.local", name: "Sunita Jadhav (Demo)", phone: "+919000000102" },
];

const prepareShopAndAccounts = async () => {
  const { slug, name } = DEMO_SHOPS.main;
  let shop = await Shop.findOne({ where: { slug } });
  if (!shop) {
    // Frontend NEXT_PUBLIC_SHOP_ID / backend DEFAULT_SHOP_ID jaisi id (default 1), khaali ho to
    const wantedId = Number(process.env.DEFAULT_SHOP_ID) || 1;
    const free = wantedId && !(await Shop.findByPk(wantedId));
    shop = await Shop.create({
      ...(free ? { id: wantedId } : {}),
      name,
      slug,
      phone: "+919000000001",
      email: "demo-shop@agriquick.local",
      address: "Demo Market Yard, Shop 12",
      city: "Pune",
      state: "Maharashtra",
      pincode: "411037",
      status: "active",
    });
    step(`demo shop bani: ${shop.name} (id ${shop.id})`);
  } else step(`demo shop pehle se: ${shop.name} (id ${shop.id})`);

  // 4 demo accounts isi shop se (super admin platform ka, shop nahi)
  for (const d of DEMO_USERS) {
    const user = await User.findOne({ where: { email: d.email } });
    if (!user) throw new Error(`${d.email} nahi mila - pehle: npm run db:seed-demo`);
    await user.update({ shopId: d.shop ? shop.id : null, status: "active" });
  }
  step("4 demo accounts demo shop se jude");

  const customerRole = await Role.findOne({ where: { key: "CUSTOMER" } });
  for (const c of DEMO_CUSTOMERS) {
    const [user] = await User.findOrCreate({ where: { email: c.email }, defaults: { name: c.name, phone: c.phone, roleId: customerRole.id, shopId: shop.id, status: "active" } });
    await user.update({ shopId: shop.id });
  }
  step(`${DEMO_CUSTOMERS.length} aur demo customers`);
  return shop;
};

const categoryId = async (slug) => {
  const c = await Category.findOne({ where: { slug, shopId: null } });
  if (!c) throw new Error(`Category "${slug}" nahi mili - pehle: npm run db:seed-catalog`);
  return c.id;
};

// ---------- flows ----------
const createDemoProducts = async (a) => {
  const P = [
    { key: "urea", name: "Demo Urea (DEMO)", cat: "fertilizers", unit: "kg", gstRate: 5, variants: [{ packSize: 45, sellingPrice: 300 }] },
    { key: "dap", name: "Demo DAP Fertilizer (DEMO)", cat: "fertilizers", unit: "kg", gstRate: 5, variants: [{ packSize: 50, sellingPrice: 1350 }, { packSize: 25, sellingPrice: 700 }] },
    { key: "maize", name: "Demo Hybrid Maize Seed (DEMO)", cat: "seeds", unit: "kg", gstRate: 0, variants: [{ packSize: 4, sellingPrice: 1200 }] },
    { key: "insect", name: "Demo Insecticide Spray (DEMO)", cat: "insecticides", unit: "ml", gstRate: 18, variants: [{ packSize: 250, sellingPrice: 320 }, { packSize: 500, sellingPrice: 600 }] },
    { key: "fungi", name: "Demo Fungicide Powder (DEMO)", cat: "fungicides", unit: "g", gstRate: 18, variants: [{ packSize: 500, sellingPrice: 380 }] },
    { key: "weed", name: "Demo Weed Killer (DEMO)", cat: "herbicides", unit: "ml", gstRate: 18, variants: [{ packSize: 1000, sellingPrice: 550 }] },
    { key: "sprayer", name: "Demo Knapsack Sprayer 16 L (DEMO)", cat: "farm-equipment", unit: "pcs", gstRate: 12, variants: [{ packSize: 1, sellingPrice: 2800 }] },
  ];
  const out = {};
  for (const p of P) {
    const res = await a.post("/products", {
      name: p.name,
      description: DEMO_NOTE,
      categoryId: await categoryId(p.cat),
      unit: p.unit,
      gstRate: p.gstRate,
      taxInclusive: true,
      specifications: [{ label: "Note", value: "Demo data - sample values only" }],
      variants: p.variants.map((v) => ({ ...v, purchasePrice: Math.round(v.sellingPrice * 0.8) })),
    });
    out[p.key] = res.product;
  }
  step(`${P.length} demo products (sample daam + GST) demo shop ke apne`);
  return out;
};

const addCatalogProducts = async (a) => {
  const keys = ["dhanuka-godiwa-super", "gromor-20-20-0-13", "kisankraft-kk-bbs-199"];
  const added = [];
  for (const key of keys) {
    const p = await Product.findOne({ where: { catalogKey: key } });
    if (!p) continue;
    const { product } = await a.get(`/products/${p.id}`);
    const v = product.variants[0];
    if (!v) continue;
    await a.put(`/products/${p.id}/variants/${v.id}/shop-price`, { sellingPrice: 999, purchasePrice: 800, isAvailable: true });
    await a.post(`/inventory/stock/${v.id}/movements`, { type: "add", reason: "opening", quantity: 5, note: "Demo opening stock" });
    added.push(product.name);
  }
  step(`asli catalog se ${added.length} products demo shop mein jode (demo daam 999 + 5 stock; GST tay nahi isliye abhi bikte nahi): ${added.join(", ")}`);
};

const stockUp = async (a, products) => {
  const { supplier } = await a.post("/suppliers", { name: "Demo Krishi Distributors (DEMO)", phone: "9000000201", city: "Pune", state: "Maharashtra", notes: "Demo supplier" });
  const v = (k, i = 0) => products[k].variants[i];
  const items = [
    [v("urea"), 60],
    [v("dap"), 30],
    [v("dap", 1), 20],
    [v("maize"), 25],
    [v("insect"), 40],
    [v("insect", 1), 20],
    [v("fungi"), 30],
    [v("weed"), 15],
    [v("sprayer"), 3], // kam -> stock alert
  ];
  const { purchase } = await a.post("/purchases", {
    supplierId: supplier.id,
    supplierInvoiceNo: "DEMO-INV-001",
    notes: "Demo purchase",
    items: items.map(([variant, quantity]) => ({ variantId: variant.id, quantity, unitPrice: Math.round(variant.sellingPrice * 0.8), gstRate: 5 })),
  });
  await a.post(`/purchases/${purchase.id}/order`);
  const fresh = (await a.get(`/purchases/${purchase.id}`)).purchase;
  await a.post(`/purchases/${purchase.id}/receive`, { items: fresh.items.map((i) => ({ itemId: i.id, quantity: i.quantity })) });
  await a.post(`/purchases/${purchase.id}/payments`, { amount: 20000, method: "cash" });
  await a.put("/inventory/settings", { defaultMinStock: 5 });
  step("supplier + purchase order: maal aaya (stock badha), 20,000 ka aadha bhugtan; sprayer kam stock (alert)");
};

const ADDRESS = (name, phone) => ({ name, phone, address: "Gat No. 12, Near Hanuman Temple (Demo)", landmark: "Demo landmark", city: "Wagholi", state: "Maharashtra", pincode: "412207" });

const placeOrder = async (who, items, { fulfillment = "pickup", address }) => {
  for (const [variantId, quantity] of items) await who.post("/cart/items", { variantId, quantity });
  const body = fulfillment === "delivery" ? { requestId: rid(), fulfillment, deliveryAddress: address } : { requestId: rid(), fulfillment, billingAddress: address };
  return (await who.post("/orders", body)).order;
};

const run = async () => {
  console.log("\nAgriQuick DEMO data\n");
  const shop = await prepareShopAndAccounts();
  const existing = await sequelize.query(`SELECT COUNT(*)::int AS n FROM orders WHERE shop_id = :id`, { replacements: { id: shop.id }, type: sequelize.QueryTypes.SELECT });
  if (existing[0].n > 0) {
    console.log(`\nDemo shop mein pehle se ${existing[0].n} orders hain - kuch nahi badla. Naya shuru: npm run db:reset -- --execute, phir db:seed-catalog aur yeh script.`);
    return;
  }
  await Product.count(); // catalog chahiye (categories)

  const server = await startServer();
  try {
    const s = await login("superadmin@agriquick.local");
    const a = await login("shopadmin@agriquick.local");
    const d = await login("delivery@agriquick.local");
    const c = await login("customer@agriquick.local");
    const c2 = await login(DEMO_CUSTOMERS[0].email);
    const c3 = await login(DEMO_CUSTOMERS[1].email);
    step("sab demo accounts ka login (asli OTP verify)");

    const products = await createDemoProducts(a);
    await addCatalogProducts(a);
    await stockUp(a, products);
    const v = (k, i = 0) => products[k].variants[i].id;

    // Delivery partner: profile (apne aap), shop verify kare, partner online
    await d.get("/delivery/me"); // profile apne aap banti hai
    const partnerUserId = (await User.findOne({ where: { email: "delivery@agriquick.local" } })).id; // partner id = user id
    await a.patch(`/delivery/partners/${partnerUserId}/verification`, { status: "VERIFIED" });
    await d.patch("/delivery/me/availability", { availability: "AVAILABLE" });
    step("delivery partner verified + online");

    // Customer: saved pata
    await c.post("/orders/addresses", { label: "Home (Demo)", ...ADDRESS("Kavita Shinde", "9000000301") });
    step("customer ka saved pata");

    // O1: ghar delivery -> confirm (bill) -> partner -> OTP + photo -> DELIVERED -> cash -> review + jawab
    const o1 = await placeOrder(c, [[v("dap"), 2], [v("insect"), 1]], { fulfillment: "delivery", address: ADDRESS("Kavita Shinde", "9000000301") });
    await a.post(`/orders/${o1.id}/status`, { status: "CONFIRMED" });
    const { assignment } = await a.put(`/delivery/orders/${o1.id}/partner`, { partnerId: partnerUserId });
    await d.post(`/delivery/me/assignments/${assignment.id}/accept`);
    await a.post(`/orders/${o1.id}/status`, { status: "READY" });
    await d.post(`/delivery/me/assignments/${assignment.id}/status`, { status: "PICKED_UP" });
    const otp = (await c.get(`/delivery/orders/${o1.id}/tracking`)).tracking.otp.code;
    await d.form(`/delivery/me/assignments/${assignment.id}/confirm`, { otp, receiverName: "Kavita Shinde", receiverRelation: "SELF", note: "Demo delivery - handed over at gate" }, { photos: PNG });
    const total1 = (await a.get(`/orders/${o1.id}`)).order.totals.grandTotal;
    await a.post("/payments", { orderId: o1.id, method: "CASH", amount: total1 });
    const r1 = await c.form("/reviews", { orderId: o1.id, productId: products.dap.id, rating: 5, comment: "Demo review: bag was sealed and delivered on time." });
    await a.put(`/reviews/${r1.review.id}/reply`, { reply: "Thank you! (demo reply)" });
    step(`O1 ${o1.orderNumber}: ghar delivery OTP + photo se pahunchi, cash bhugtan, review + jawab`);

    // O2: pickup -> pahuncha -> poora udhar (khata) -> khata mein aadha jama -> shikayat
    const o2 = await placeOrder(c2, [[v("urea"), 4], [v("weed"), 1]], { address: ADDRESS("Ramesh Patil", "9000000101") });
    for (const st of ["CONFIRMED", "READY", "DELIVERED"]) await a.post(`/orders/${o2.id}/status`, { status: st });
    const total2 = (await a.get(`/orders/${o2.id}`)).order.totals.grandTotal;
    await a.post("/payments", { orderId: o2.id, method: "UDHAAR", amount: total2 });
    const accounts = (await a.get("/khata/accounts?search=Ramesh")).accounts || [];
    if (accounts[0]) await a.post(`/khata/accounts/${accounts[0].id}/entries`, { requestId: rid(), kind: "payment", amount: Math.round(total2 / 2), method: "CASH", description: "Demo part payment" });
    const { complaint } = await c2.post("/complaints", { category: "ORDER", subject: "One bag slightly torn (demo)", description: "Demo complaint: one urea bag had a small tear.", orderId: o2.id });
    await a.post(`/complaints/${complaint.id}/messages`, { message: "Sorry! We will replace it on your next visit. (demo)" });
    step(`O2 ${o2.orderNumber}: pickup, poora udhar -> khata, aadha jama, shikayat + jawab`);

    // O3: ghar delivery, partner ko diya + maana, pack ho gaya (partner ke panel mein chalu) + UPI aadha
    const o3 = await placeOrder(c3, [[v("maize"), 2], [v("fungi"), 2]], { fulfillment: "delivery", address: ADDRESS("Sunita Jadhav", "9000000102") });
    await a.post(`/orders/${o3.id}/status`, { status: "CONFIRMED" });
    const asg3 = (await a.put(`/delivery/orders/${o3.id}/partner`, { partnerId: partnerUserId })).assignment;
    await d.post(`/delivery/me/assignments/${asg3.id}/accept`);
    await a.post(`/orders/${o3.id}/status`, { status: "READY" });
    await a.post("/payments", { orderId: o3.id, method: "UPI", amount: 1000, transactionId: "DEMOUPI000123" });
    step(`O3 ${o3.orderNumber}: delivery partner ke paas (READY), UPI se aadha bhugtan`);

    // O4: abhi PENDING (shop ko confirm karna hai)
    const o4 = await placeOrder(c, [[v("urea"), 2]], { address: ADDRESS("Kavita Shinde", "9000000301") });
    step(`O4 ${o4.orderNumber}: PENDING - shop admin ke "confirm karein" mein`);

    // O5: customer ne cancel kiya
    const o5 = await placeOrder(c2, [[v("insect", 1), 1]], { address: ADDRESS("Ramesh Patil", "9000000101") });
    await c2.post(`/orders/${o5.id}/cancel`, { reason: "Ordered by mistake (demo)" });
    step(`O5 ${o5.orderNumber}: customer ne cancel kiya (stock wapas)`);

    // O6: pickup pahuncha, cash, review
    const o6 = await placeOrder(c3, [[v("sprayer"), 1]], { address: ADDRESS("Sunita Jadhav", "9000000102") });
    for (const st of ["CONFIRMED", "READY", "DELIVERED"]) await a.post(`/orders/${o6.id}/status`, { status: st });
    const total6 = (await a.get(`/orders/${o6.id}`)).order.totals.grandTotal;
    await a.post("/payments", { orderId: o6.id, method: "CASH", amount: total6 });
    await c3.form("/reviews", { orderId: o6.id, productId: products.sprayer.id, rating: 4, comment: "Demo review: works well, strap could be better." });
    step(`O6 ${o6.orderNumber}: pickup, cash, review`);

    // Khata: walk-in kisan (bina account)
    const { account } = await a.post("/khata/accounts", { name: "Dattatray More (Demo)", phone: "9000000401", village: "Uruli (Demo)", creditDays: 30, openingBalance: "1500", openingDate: today() });
    await a.post(`/khata/accounts/${account.id}/entries`, { requestId: rid(), kind: "udhar", amount: 2400, description: "Demo: 2 bags DAP on credit", dueDate: daysFromNow(20) });
    step("khata: walk-in kisan ka purana baaki + naya udhar");

    // Kharche, offers, ghoshna, cart + wishlist
    for (const [category, amount, description] of [["RENT", 8000, "Demo: shop rent"], ["SALARY", 6000, "Demo: helper salary"], ["TRANSPORT", 1200, "Demo: tempo charges"]]) await a.post("/reports/expenses", { category, amount, description, expenseDate: today() });
    await s.post("/offers", { title: "DEMO Kharif offer 5%", code: "DEMOKHARIF5", discountType: "PERCENT", discountValue: 5, startsAt: today(), endsAt: daysFromNow(30) });
    await a.post("/offers", { title: "DEMO Rs 50 off on sprayers", discountType: "FLAT", discountValue: 50, startsAt: today(), endsAt: daysFromNow(15) });
    await s.post("/platform/announcements", { title: "Welcome to the AgriQuick demo", message: "This is demo data. Explore orders, khata, delivery and reports.", roles: ["CUSTOMER", "SHOP_ADMIN", "DELIVERY_PARTNER"] });
    await c.post("/cart/items", { variantId: v("maize"), quantity: 1 });
    await c.put(`/cart/wishlist/${products.sprayer.id}`, {});
    step("kharche (3), offers (platform + shop), ghoshna, customer cart + wishlist");
  } finally {
    server.kill();
  }

  console.log(`\nDEMO data taiyaar. Login page par "Quick login" (DEV_LOGIN=true) se kisi bhi role se kholo.`);
  console.log(`Demo shop id: ${shop.id}${shop.id !== (Number(process.env.DEFAULT_SHOP_ID) || 1) ? `  -> backend .env DEFAULT_SHOP_ID aur frontend NEXT_PUBLIC_SHOP_ID mein ${shop.id} likhein` : ""}`);
};

try {
  await run();
} catch (err) {
  console.error(`\nDemo data fail: ${err.message}`);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}

