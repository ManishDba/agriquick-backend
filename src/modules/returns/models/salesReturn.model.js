import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { User } from "../../authentication/models/index.js";
import { Order, OrderItem } from "../../orders/models/index.js";
import { Invoice } from "../../invoices/models/index.js";
import { Payment } from "../../payments/models/index.js";
import { StockBatch } from "../../inventory/models/index.js";
import { SALES_REASONS, CONDITIONS, STOCK_RESULTS, SETTLEMENTS } from "../config/return.options.js";

// Grahak se wapas aaya maal (asli invoice ke against). Banne ke baad badalta nahi; bill bhi waisa hi rehta hai.
//   totalAmount = dueAdjusted (order ka baaki ghata) + refundAmount (paisa wapas / khate mein)
//   Refund ki haalat yahan SAVE NAHI: payments ke refund records (salesReturnId) se.
//   shopId + requestId unique: wahi form dobara = wahi wapsi
const SalesReturn = sequelize.define(
  "SalesReturn",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    number: { type: DataTypes.STRING(20), allowNull: false }, // SR-00012
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    invoiceId: { type: DataTypes.INTEGER, allowNull: false },
    returnDate: { type: DataTypes.DATEONLY, allowNull: false },
    taxableTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    totalAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    dueAdjusted: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    refundAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    settlement: { type: DataTypes.ENUM(...SETTLEMENTS) }, // khaali: paisa dena hi nahi tha / sab udhaar mein gaya
    note: { type: DataTypes.STRING(500) },
    requestId: { type: DataTypes.STRING(64), allowNull: false },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "sales_returns",
    underscored: true,
    indexes: [{ unique: true, fields: ["number"] }, { unique: true, fields: ["shop_id", "request_id"] }, { fields: ["order_id"] }, { fields: ["shop_id", "return_date"] }],
  }
);

export const SalesReturnItem = sequelize.define(
  "SalesReturnItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    salesReturnId: { type: DataTypes.INTEGER, allowNull: false },
    orderItemId: { type: DataTypes.INTEGER, allowNull: false },
    variantId: { type: DataTypes.INTEGER },
    batchId: { type: DataTypes.INTEGER }, // khaali: bikri mein batch darj nahi tha
    batchNumber: { type: DataTypes.STRING(50) },
    expiryDate: { type: DataTypes.DATEONLY },
    productName: { type: DataTypes.STRING(200), allowNull: false },
    variantName: { type: DataTypes.STRING(60), allowNull: false },
    quantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
    reason: { type: DataTypes.ENUM(...SALES_REASONS), allowNull: false },
    condition: { type: DataTypes.ENUM(...CONDITIONS), allowNull: false },
    stockResult: { type: DataTypes.ENUM(...STOCK_RESULTS), allowNull: false },
    taxableAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstRate: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    gstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    totalAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  },
  { tableName: "sales_return_items", underscored: true, updatedAt: false, indexes: [{ fields: ["sales_return_id"] }, { fields: ["order_item_id"] }] }
);

// RESTRICT: hisaab chupchap na mite
SalesReturn.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
SalesReturn.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "RESTRICT" });
SalesReturn.belongsTo(Invoice, { foreignKey: "invoiceId", as: "invoice", onDelete: "RESTRICT" });
SalesReturn.belongsTo(User, { foreignKey: "createdBy", as: "creator", onDelete: "SET NULL" });
SalesReturn.hasMany(SalesReturnItem, { foreignKey: "salesReturnId", as: "items", onDelete: "CASCADE" });
SalesReturnItem.belongsTo(SalesReturn, { foreignKey: "salesReturnId", as: "salesReturn", onDelete: "CASCADE" });
SalesReturnItem.belongsTo(OrderItem, { foreignKey: "orderItemId", as: "orderItem", onDelete: "RESTRICT" });
SalesReturnItem.belongsTo(StockBatch, { foreignKey: "batchId", as: "batch", onDelete: "SET NULL" });
SalesReturn.hasMany(Payment, { foreignKey: "salesReturnId", as: "refunds" });
Payment.belongsTo(SalesReturn, { foreignKey: "salesReturnId", as: "salesReturn", onDelete: "RESTRICT" });

export default SalesReturn;
