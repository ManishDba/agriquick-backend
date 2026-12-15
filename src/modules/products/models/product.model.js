import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import Category from "../../categories/models/category.model.js";
import Brand from "../../brands/models/brand.model.js";
import Supplier from "../../suppliers/models/supplier.model.js";
import { UNITS, PRODUCT_STATUSES } from "../config/product.options.js";

// Product (Urea, DAP, Hybrid Maize Seeds...). Daam/SKU variants (pack size) par hote hain.
//   shopId null -> global catalog (SUPER_ADMIN); shops apna daam rakh sakti hain (VariantShopPrice)
//   shopId 5    -> sirf us shop ka (SHOP_ADMIN)
// Delete nahi: band (inactive), taaki orders/stock ka hisaab bacha rahe.
const Product = sequelize.define(
  "Product",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: true },
    name: { type: DataTypes.STRING(200), allowNull: false },
    slug: { type: DataTypes.STRING(220), allowNull: false },
    description: { type: DataTypes.TEXT },
    categoryId: { type: DataTypes.INTEGER, allowNull: false },
    brandId: { type: DataTypes.INTEGER, allowNull: true },
    supplierId: { type: DataTypes.INTEGER, allowNull: true }, // sirf shop product (supplier shop ka hota hai)
    unit: { type: DataTypes.ENUM(...UNITS), allowNull: false, defaultValue: "kg" },
    // % ; null = abhi tay nahi (asli catalog mein GST anuman se nahi bharte) -> tay hone tak bikta nahi
    gstRate: { type: DataTypes.DECIMAL(5, 2), allowNull: true, defaultValue: 0 },
    taxInclusive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }, // bikri daam mein GST shamil
    status: { type: DataTypes.ENUM(...PRODUCT_STATUSES), allowNull: false, defaultValue: "active" },
    createdBy: { type: DataTypes.INTEGER },
    // Asli catalog ki jaankari (manufacturer ke public page se; source ke bina koi spec nahi)
    manufacturer: { type: DataTypes.STRING(150) },
    specifications: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] }, // [{ label, value }]
    sourceUrl: { type: DataTypes.STRING(500) },
    // Seed script ki pakki pehchaan (dobara chalane par duplicate nahi); haath se bane product mein null
    catalogKey: { type: DataTypes.STRING(80), unique: true },
  },
  {
    tableName: "products",
    underscored: true,
    indexes: [{ fields: ["shop_id"] }, { fields: ["category_id"] }, { fields: ["brand_id"] }, { fields: ["status"] }],
  }
);

// RESTRICT: category/brand/supplier/shop delete se product chupchap bina category ya global na ban jaye
Product.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
Product.belongsTo(Category, { foreignKey: "categoryId", as: "category", onDelete: "RESTRICT" });
Product.belongsTo(Brand, { foreignKey: "brandId", as: "brand", onDelete: "RESTRICT" });
Product.belongsTo(Supplier, { foreignKey: "supplierId", as: "supplier", onDelete: "RESTRICT" });

export default Product;
