import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import PurchaseOrder from "./purchaseOrder.model.js";
import { Product, ProductVariant } from "../../products/index.js";
import { User } from "../../authentication/models/index.js";
import { PAYMENT_METHODS } from "../config/purchase.options.js";

// PO ki line: ek pack size, kitna mangwaya, kitna aaya, daam, discount, GST.
export const PurchaseOrderItem = sequelize.define(
  "PurchaseOrderItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    purchaseOrderId: { type: DataTypes.INTEGER, allowNull: false },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    quantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false }, // mangwaya (pack)
    receivedQuantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: 0 },
    unitPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: false }, // ek pack ka daam, GST ke bina
    discount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 }, // poori line par (rupaye)
    gstRate: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    lineSubtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    taxableAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    lineTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "purchase_order_items", underscored: true, indexes: [{ fields: ["purchase_order_id"] }, { fields: ["variant_id"] }] }
);

// Maal aane ki ek entry (ek PO ke kai receipts ho sakte hain: thoda-thoda maal)
export const PurchaseReceipt = sequelize.define(
  "PurchaseReceipt",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    purchaseOrderId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    receivedDate: { type: DataTypes.DATEONLY, allowNull: false },
    supplierInvoiceNo: { type: DataTypes.STRING(50) },
    note: { type: DataTypes.STRING(500) },
    value: { type: DataTypes.DECIMAL(14, 2), allowNull: false }, // is entry ke maal ki keemat (GST samet)
    createdBy: { type: DataTypes.INTEGER },
  },
  { tableName: "purchase_receipts", underscored: true, updatedAt: false, indexes: [{ fields: ["purchase_order_id"] }] }
);

export const PurchaseReceiptItem = sequelize.define(
  "PurchaseReceiptItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    receiptId: { type: DataTypes.INTEGER, allowNull: false },
    purchaseOrderItemId: { type: DataTypes.INTEGER, allowNull: false },
    batchId: { type: DataTypes.INTEGER }, // is maal ka batch (inventory: stock_batches); khaali = batch darj nahi
    batchNumber: { type: DataTypes.STRING(50) }, // us waqt ki copy
    expiryDate: { type: DataTypes.DATEONLY },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    quantity: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
  },
  { tableName: "purchase_receipt_items", underscored: true, timestamps: false }
);

// Supplier ko payment (is PO ke against)
export const PurchasePayment = sequelize.define(
  "PurchasePayment",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    purchaseOrderId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    paymentDate: { type: DataTypes.DATEONLY, allowNull: false },
    method: { type: DataTypes.ENUM(...PAYMENT_METHODS), allowNull: false, defaultValue: "cash" },
    reference: { type: DataTypes.STRING(100) }, // UPI ref, cheque no.
    note: { type: DataTypes.STRING(500) },
    createdBy: { type: DataTypes.INTEGER },
  },
  { tableName: "purchase_payments", underscored: true, updatedAt: false, indexes: [{ fields: ["purchase_order_id"] }] }
);

PurchaseOrder.hasMany(PurchaseOrderItem, { foreignKey: "purchaseOrderId", as: "items", onDelete: "CASCADE" });
PurchaseOrderItem.belongsTo(PurchaseOrder, { foreignKey: "purchaseOrderId", onDelete: "CASCADE" });
PurchaseOrderItem.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "RESTRICT" });
PurchaseOrderItem.belongsTo(ProductVariant, { foreignKey: "variantId", as: "variant", onDelete: "RESTRICT" });

PurchaseOrder.hasMany(PurchaseReceipt, { foreignKey: "purchaseOrderId", as: "receipts", onDelete: "RESTRICT" });
PurchaseReceipt.belongsTo(PurchaseOrder, { foreignKey: "purchaseOrderId", onDelete: "RESTRICT" });
PurchaseReceipt.belongsTo(User, { foreignKey: "createdBy", as: "user", onDelete: "SET NULL" });
PurchaseReceipt.hasMany(PurchaseReceiptItem, { foreignKey: "receiptId", as: "items", onDelete: "CASCADE" });
PurchaseReceiptItem.belongsTo(PurchaseReceipt, { foreignKey: "receiptId", onDelete: "CASCADE" });
PurchaseReceiptItem.belongsTo(PurchaseOrderItem, { foreignKey: "purchaseOrderItemId", as: "orderItem", onDelete: "RESTRICT" });

PurchaseOrder.hasMany(PurchasePayment, { foreignKey: "purchaseOrderId", as: "payments", onDelete: "RESTRICT" });
PurchasePayment.belongsTo(PurchaseOrder, { foreignKey: "purchaseOrderId", onDelete: "RESTRICT" });
PurchasePayment.belongsTo(User, { foreignKey: "createdBy", as: "user", onDelete: "SET NULL" });
