import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { User } from "../../authentication/models/index.js";
import { Supplier } from "../../suppliers/index.js";
import { PurchaseOrder, PurchaseReceiptItem } from "../../purchases/index.js";
import { StockBatch } from "../../inventory/models/index.js";
import { PURCHASE_REASONS } from "../config/return.options.js";

// Supplier ko wapas gaya maal (asli kharid ke against). Rakam supplier ke khate (type "return") + PO ke baaki se ghatti hai.
const PurchaseReturn = sequelize.define(
  "PurchaseReturn",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    number: { type: DataTypes.STRING(20), allowNull: false }, // PR-00012
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    purchaseOrderId: { type: DataTypes.INTEGER, allowNull: false },
    supplierId: { type: DataTypes.INTEGER, allowNull: false },
    returnDate: { type: DataTypes.DATEONLY, allowNull: false },
    taxableTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    totalAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    note: { type: DataTypes.STRING(500) },
    requestId: { type: DataTypes.STRING(64), allowNull: false },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "purchase_returns",
    underscored: true,
    indexes: [{ unique: true, fields: ["number"] }, { unique: true, fields: ["shop_id", "request_id"] }, { fields: ["purchase_order_id"] }, { fields: ["shop_id", "return_date"] }],
  }
);

export const PurchaseReturnItem = sequelize.define(
  "PurchaseReturnItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    purchaseReturnId: { type: DataTypes.INTEGER, allowNull: false },
    receiptItemId: { type: DataTypes.INTEGER, allowNull: false }, // maal aane ki asli entry (line + batch)
    purchaseOrderItemId: { type: DataTypes.INTEGER, allowNull: false },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    batchId: { type: DataTypes.INTEGER }, // jis batch se nikla
    batchNumber: { type: DataTypes.STRING(50) },
    expiryDate: { type: DataTypes.DATEONLY },
    productName: { type: DataTypes.STRING(200), allowNull: false },
    variantName: { type: DataTypes.STRING(60), allowNull: false },
    quantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
    reason: { type: DataTypes.ENUM(...PURCHASE_REASONS), allowNull: false },
    taxableAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstRate: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    gstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    totalAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  },
  { tableName: "purchase_return_items", underscored: true, updatedAt: false, indexes: [{ fields: ["purchase_return_id"] }, { fields: ["receipt_item_id"] }] }
);

PurchaseReturn.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
PurchaseReturn.belongsTo(PurchaseOrder, { foreignKey: "purchaseOrderId", as: "purchase", onDelete: "RESTRICT" });
PurchaseReturn.belongsTo(Supplier, { foreignKey: "supplierId", as: "supplier", onDelete: "RESTRICT" });
PurchaseReturn.belongsTo(User, { foreignKey: "createdBy", as: "creator", onDelete: "SET NULL" });
PurchaseReturn.hasMany(PurchaseReturnItem, { foreignKey: "purchaseReturnId", as: "items", onDelete: "CASCADE" });
PurchaseReturnItem.belongsTo(PurchaseReturn, { foreignKey: "purchaseReturnId", as: "purchaseReturn", onDelete: "CASCADE" });
PurchaseReturnItem.belongsTo(PurchaseReceiptItem, { foreignKey: "receiptItemId", as: "receiptItem", onDelete: "RESTRICT" });
PurchaseReturnItem.belongsTo(StockBatch, { foreignKey: "batchId", as: "batch", onDelete: "SET NULL" });

export default PurchaseReturn;
