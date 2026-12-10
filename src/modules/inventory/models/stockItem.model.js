import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { Product, ProductVariant } from "../../products/models/index.js";

// Ek shop mein ek pack size (variant) ka stock. Row tab banti hai jab pehla badlaav ho;
// na ho to stock 0 maana jata hai.
//   quantity  = haath mein (on hand)
//   reserved  = orders ke liye rakha (aage orders module)
//   available = quantity - reserved  (yahi bik sakta hai)
// Pack size ki ginti (45 kg ki 10 bori = 10). Khula maal (kg) ke liye 3 decimal tak.
const StockItem = sequelize.define(
  "StockItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    quantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: 0 },
    reserved: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: 0 },
    minStock: { type: DataTypes.DECIMAL(14, 3), allowNull: true }, // khaali -> shop ki default
    lastMovementAt: { type: DataTypes.DATE },
  },
  {
    tableName: "stock_items",
    underscored: true,
    indexes: [{ unique: true, fields: ["shop_id", "variant_id"] }, { fields: ["shop_id", "product_id"] }],
  }
);

// RESTRICT: shop/product/variant hate to stock ka hisaab chupchap na mite
StockItem.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
StockItem.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "RESTRICT" });
StockItem.belongsTo(ProductVariant, { foreignKey: "variantId", as: "variant", onDelete: "RESTRICT" });

export default StockItem;
