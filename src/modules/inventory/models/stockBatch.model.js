import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import StockItem from "./stockItem.model.js";
import Shop from "../../shops/models/shop.model.js";
import { Product, ProductVariant } from "../../products/models/index.js";

// Ek shop ke ek pack ka ek batch (lot): kab bana, kab khatam, kis daam par, kitna bacha.
//   stock_items.quantity = saare batches ka jod + bina batch ka maal (purana stock, jiska batch darj nahi)
// Isliye purana stock jaisa ka taisa chalta hai; batch dheere-dheere jode ja sakte hain.
// Maatra SIRF inventory.service (applyStockMovement) badalta hai - stock_items row LOCK ke andar.
const StockBatch = sequelize.define(
  "StockBatch",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    stockItemId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    batchNumber: { type: DataTypes.STRING(50), allowNull: false },
    mfgDate: { type: DataTypes.DATEONLY },
    expiryDate: { type: DataTypes.DATEONLY }, // khaali: khatam nahi hota (jaise upkaran). Is din tak bikta hai.
    purchasePrice: { type: DataTypes.DECIMAL(12, 2) },
    sellingPrice: { type: DataTypes.DECIMAL(12, 2) }, // khaali: shop ka normal daam (counter billing mein lagta hai)
    quantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: 0 },
    // Aakhri expiry suchna kis seema par gayi (30 / 15 / 7 / 0 = khatam) - wahi suchna do baar nahi
    expiryAlertStage: { type: DataTypes.INTEGER },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "stock_batches",
    underscored: true,
    indexes: [
      { unique: true, fields: ["shop_id", "variant_id", "batch_number"] },
      { fields: ["stock_item_id"] },
      { fields: ["shop_id", "expiry_date"] },
    ],
  }
);

// RESTRICT: batch ka hisaab chupchap na mite
StockBatch.belongsTo(StockItem, { foreignKey: "stockItemId", as: "stockItem", onDelete: "RESTRICT" });
StockBatch.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
StockBatch.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "RESTRICT" });
StockBatch.belongsTo(ProductVariant, { foreignKey: "variantId", as: "variant", onDelete: "RESTRICT" });

export default StockBatch;
