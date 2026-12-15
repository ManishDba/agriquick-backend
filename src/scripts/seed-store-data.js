// Ek shop ko asli dukaan jaisa bharo (home page / catalog design jaisa dikhe):  npm run db:seed-store -- --shop=1
//   - catalog ke products par us shop ka SAMPLE daam (shop price) + opening stock (asli stock movement se)
//   - jin catalog products ka GST tay nahi: shreni ki aam dar (khad 5%, beej 0%, dawaiyan / growth 18%, upkaran 12%)
//   - jin products ke manufacturer page par pack size nahi tha: aam pack size (jaise Urea 45 kg bag)
// Daam / stock SAMPLE hain (asli MRP / bhaav nahi) - shop admin baad mein apne daam daale.
// Sab badlaav app_settings "store-sample.shop.<id>" mein likhe jaate hain:
//   npm run db:seed-store -- --shop=1 --remove   -> sab wapas (daam, stock 0, jode pack, GST null)
// Dobara chalana safe (pehle se ho to kuch nahi). Production mein sirf --production-db=<DB_NAME> ke saath.
import "dotenv/config";
import sequelize from "../config/db.js";
import "../modules/index.js";
import { Shop } from "../modules/shops/index.js";
import { Category } from "../modules/categories/index.js";
import { Product, ProductVariant, VariantShopPrice } from "../modules/products/index.js";
import { applyStockMovement, StockItem } from "../modules/inventory/index.js";
import AppSetting from "../modules/theme/models/appSetting.model.js";

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const REMOVE = args.includes("--remove");
const SHOP_ID = Number(opt("shop") || process.env.DEFAULT_SHOP_ID || 1);
const KEY = `store-sample.shop.${SHOP_ID}`;

if (process.env.NODE_ENV === "production" && opt("production-db") !== process.env.DB_NAME) {
  console.error(`PRODUCTION database (${process.env.DB_NAME}): tabhi chalega jab --production-db=<DB_NAME> sahi ho.`);
  process.exit(1);
}

// Shreni (category slug) -> GST %
const GST_BY_CATEGORY = { fertilizers: 5, seeds: 0, insecticides: 18, herbicides: 18, fungicides: 18, pesticides: 18, "plant-growth-regulators": 18, "farm-equipment": 12 };

// catalogKey -> { rate: ₹ per unit (kg / ml / g / packet / pcs) ya price: pehle pack ka ₹, packs: jab catalog mein pack nahi }
const SAMPLE = {
  "iffco-neem-coated-urea": { price: 266.5, packs: [[45, "45 kg bag"]] },
  "iffco-npk-10-26-26": { price: 1470, packs: [[50, "50 kg bag"]] },
  "iffco-nano-urea-plus-liquid": { price: 225, packs: [[500, "500 ml bottle"]] },
  "iffco-nano-dap-liquid": { price: 600, packs: [[500, "500 ml bottle"]] },
  "gromor-20-20-0-13": { rate: 26 },
  "gromor-mop": { rate: 34 },
  "gromor-paramfos-16-20-0-13": { price: 1250, packs: [[50, "50 kg bag"]] },
  "bayer-confidor": { rate: 1.6 },
  "bayer-confidor-super": { rate: 2.0 },
  "fmc-coragen": { rate: 16, packs: [[60, "60 ml"], [150, "150 ml"]] },
  "dhanuka-dhanulux": { rate: 0.45 },
  "dhanuka-dhanpreet": { rate: 2.2 },
  "dhanuka-zapac": { rate: 5 },
  "dhanuka-decide": { rate: 1.5 },
  "dhanuka-godiwa-super": { rate: 2.6 },
  "dhanuka-sixer": { rate: 0.55 },
  "dhanuka-conika": { rate: 1.6 },
  "dhanuka-zanet": { rate: 2.4 },
  "dhanuka-targa-super": { rate: 1.3 },
  "dhanuka-dhanutop": { rate: 0.75 },
  "dhanuka-weedmar-super": { rate: 0.42 },
  "mahyco-mrr-8040-mustard": { price: 650, packs: [[1, "1 kg packet"]] },
  "mahyco-mrm-4066-maize": { price: 1450, packs: [[1, "4 kg packet"]] },
  "mahyco-balraj-plus-mrc-7365": { price: 864, packs: [[1, "475 g packet"]] },
  "mahyco-passion-plus-mrc-7361": { price: 864, packs: [[1, "475 g packet"]] },
  "mahyco-bahubali-mrc-7918": { price: 864, packs: [[1, "475 g packet"]] },
  "mahyco-baazigar-c-9313": { price: 864, packs: [[1, "475 g packet"]] },
  "dhanuka-maxyld": { rate: 0.6 },
  "iffco-sagarika-liquid": { price: 300, packs: [[500, "500 ml bottle"], [1000, "1 L bottle"]] },
  "coromandel-fantac-plus": { rate: 1.1 },
  "kisankraft-kk-bbs-199": { price: 4400 },
  "kisankraft-kk-bbs-201": { price: 5200 },
  "kisankraft-kk-bbs-185": { price: 4200 },
  "aspee-turrbo-xl": { price: 6800, stock: 3 }, // kam stock (alert dikhe)
  "kisankraft-kk-msd-b1": { price: 11300, stock: 2 },
  "kisankraft-kk-afs-jp05": { price: 400 },
};

const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);
/** Bade pack mein per-unit thoda sasta (jaise dukaan par) */
const packPrice = (sample, size, smallest) => {
  if (sample.rate === undefined) return round5(sample.price * (size / smallest) * (size > smallest ? 0.92 : 1));
  const factor = size <= smallest ? 1 : Math.max(0.8, 1 - 0.04 * Math.log2(size / smallest));
  return round5(sample.rate * size * factor);
};
/** Har pack ka alag-alag stock (seedha hash se, har baar wahi) */
const stockFor = (key, label, unit) => {
  const h = [...`${key}${label}`].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
  return unit === "pcs" ? 4 + (h % 9) : unit === "kg" ? 30 + (h % 70) : 12 + (h % 48);
};

const categorySlugs = async () => new Map((await Category.findAll({ attributes: ["id", "slug"] })).map((c) => [c.id, c.slug]));

const seed = async () => {
  const shop = await Shop.findByPk(SHOP_ID);
  if (!shop) throw new Error(`Shop ${SHOP_ID} nahi mili`);
  if (await AppSetting.findByPk(KEY)) {
    console.log(`"${shop.name}" mein sample store data pehle se hai - kuch nahi badla. Hatana: npm run db:seed-store -- --shop=${SHOP_ID} --remove`);
    return;
  }
  const slugs = await categorySlugs();
  const record = { gstSet: [], variantsAdded: [], priced: [], stocked: [] };
  const log = { products: 0, packs: 0, skipped: [] };

  const products = await Product.findAll({ where: { shopId: null, status: "active" }, include: [{ model: ProductVariant, as: "variants" }] });
  for (const p of products) {
    const sample = SAMPLE[p.catalogKey];
    if (!sample) {
      log.skipped.push(p.name);
      continue;
    }
    await sequelize.transaction(async (transaction) => {
      if (p.gstRate === null) {
        const slug = slugs.get(p.categoryId);
        await p.update({ gstRate: GST_BY_CATEGORY[slug] ?? 18 }, { transaction });
        record.gstSet.push(p.id);
      }
      let variants = p.variants.filter((v) => v.status === "active");
      if (!variants.length && sample.packs) {
        variants = [];
        for (const [i, [size, label]] of sample.packs.entries()) {
          const sku = `AQ-${p.catalogKey}-${label}`.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/-+$/, "").slice(0, 50);
          const v = await ProductVariant.create({ productId: p.id, shopId: null, name: label, packSize: size, sku, sellingPrice: null, purchasePrice: null, status: "active", sortOrder: i }, { transaction });
          record.variantsAdded.push(v.id);
          variants.push(v);
        }
      }
      const smallest = Math.min(...variants.map((v) => Number(v.packSize)));
      for (const v of variants) {
        const price = packPrice(sample, Number(v.packSize), smallest);
        await VariantShopPrice.upsert({ variantId: v.id, shopId: SHOP_ID, sellingPrice: price, purchasePrice: Math.round(price * 0.85), isAvailable: true }, { transaction });
        record.priced.push(v.id);
        const quantity = sample.stock ?? stockFor(p.catalogKey, v.name || v.packSize, p.unit);
        await applyStockMovement({ shopId: SHOP_ID, variantId: v.id, type: "add", reason: "opening", quantity, note: "Opening stock (sample store data)", userId: null }, { transaction });
        record.stocked.push(v.id);
        log.packs += 1;
      }
    });
    log.products += 1;
  }
  await AppSetting.create({ key: KEY, value: record });
  console.log(`\n"${shop.name}" (id ${SHOP_ID}): ${log.products} products, ${log.packs} packs - sample daam + opening stock; GST tay kiya: ${record.gstSet.length}; naye pack: ${record.variantsAdded.length}`);
  if (log.skipped.length) console.log(`chhode (sample daam nahi): ${log.skipped.join(", ")}`);
  console.log(`Hatana: npm run db:seed-store -- --shop=${SHOP_ID} --remove`);
};

const remove = async () => {
  const row = await AppSetting.findByPk(KEY);
  if (!row) {
    console.log("Is shop mein sample store data nahi mila - kuch nahi badla.");
    return;
  }
  const r = row.value;
  await sequelize.transaction(async (transaction) => {
    for (const variantId of r.stocked) {
      const item = await StockItem.findOne({ where: { shopId: SHOP_ID, variantId }, transaction });
      if (item && Number(item.quantity) > 0 && Number(item.reserved) === 0) {
        await applyStockMovement({ shopId: SHOP_ID, variantId, type: "set", reason: "correction", quantity: 0, note: "Sample store data removed", userId: null }, { transaction });
      }
    }
    await VariantShopPrice.destroy({ where: { shopId: SHOP_ID, variantId: r.priced }, transaction });
    // Jode pack: kisi order / stock itihaas mein ho to band karo, warna hata do
    for (const id of r.variantsAdded) {
      const used = (await sequelize.query(`SELECT EXISTS (SELECT 1 FROM order_items WHERE variant_id = :id) OR EXISTS (SELECT 1 FROM stock_movements WHERE variant_id = :id) AS used`, { replacements: { id }, type: sequelize.QueryTypes.SELECT, transaction }))[0].used;
      if (used) await ProductVariant.update({ status: "inactive" }, { where: { id }, transaction });
      else await ProductVariant.destroy({ where: { id }, transaction });
    }
    await Product.update({ gstRate: null }, { where: { id: r.gstSet }, transaction });
    await row.destroy({ transaction });
  });
  console.log(`Sample store data hataya: ${r.priced.length} daam, stock 0, ${r.variantsAdded.length} pack, GST wapas "tay nahi" (${r.gstSet.length}).`);
};

try {
  await (REMOVE ? remove() : seed());
} catch (err) {
  console.error("Store data fail:", err.message);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
