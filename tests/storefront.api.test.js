// Home page (/api/cart/storefront, public) + sample store data script (daam / stock dalna aur --remove se hatana).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cleanup, startServer, sequelize, Shop } from "./helpers.js";
import { VariantShopPrice } from "../src/modules/products/models/index.js";
import { StockItem, StockMovement } from "../src/modules/inventory/models/index.js";

let srv;
let shop;
const run = (...extra) => spawnSync(process.execPath, ["src/scripts/seed-store-data.js", `--shop=${shop.id}`, ...extra], { encoding: "utf8", env: { ...process.env, NOTIFY_CONSOLE_QUIET: "true" } });

before(async () => {
  await cleanup();
  srv = await startServer(5055);
  shop = await Shop.create({ name: "Test Shop Store", slug: "test-shop-store", phone: "+919822011900", address: "Plot 1, Market Yard", city: "Hathras", pincode: "204101" });
  const catalog = spawnSync(process.execPath, ["src/scripts/seed-catalog.js"], { encoding: "utf8" }); // asli catalog (pehle se ho to skip)
  assert.equal(catalog.status, 0, catalog.stderr);
});

after(async () => {
  srv?.stop();
  run("--remove");
  await StockMovement.destroy({ where: { shopId: shop.id } });
  await StockItem.destroy({ where: { shopId: shop.id } });
  await cleanup();
  await sequelize.close();
});

test("khaali shop: storefront chalta hai (bina login), shop ki jaankari, koi product nahi", async () => {
  const res = await srv.api(`/cart/storefront?shopId=${shop.id}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.shop.name, res.data.shop.city, res.data.totals.products], ["Test Shop Store", "Hathras", 0]);
  assert.deepEqual([res.data.featured.length, res.data.seasonal.length], [0, 0]);
});

test("sample store data: daam + stock -> storefront bhara (8 + 8, shreni ki ginti); dobara chalana = kuch nahi; --remove = wapas khaali", async () => {
  let out = run();
  assert.equal(out.status, 0, out.stderr);
  assert.ok((await VariantShopPrice.count({ where: { shopId: shop.id } })) >= 30);
  let res = await srv.api(`/cart/storefront?shopId=${shop.id}`);
  assert.equal(res.data.featured.length, 8);
  assert.equal(res.data.seasonal.length, 8);
  assert.ok(res.data.categories.some((c) => c.slug === "fertilizers" && c.productCount > 0));
  assert.ok(res.data.featured.every((p) => p.status === "ok" && p.variants.every((v) => v.price > 0)));

  out = run();
  assert.match(out.stdout, /pehle se hai/);

  out = run("--remove");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(await VariantShopPrice.count({ where: { shopId: shop.id } }), 0);
  res = await srv.api(`/cart/storefront?shopId=${shop.id}`);
  assert.equal(res.data.totals.products, 0);
});
