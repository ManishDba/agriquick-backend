import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { User } from "../../authentication/models/index.js";
import { Order } from "../../orders/models/index.js";
import { INVOICE_STATUSES, SUPPLY_TYPES } from "../config/invoice.options.js";

// Tax invoice (bill): order ka pakka kaagaz. Bechne wale (shop + GSTIN), khareedne wale, pate,
// lines aur rakam sab COPY (snapshot) hain: baad mein shop/order/product badle to bhi bill wahi rahe.
//   orderId unique -> ek order ka ek hi invoice
//   invoiceNumber shop + financial year mein unique, kram se (InvoiceCounter)
// Payment ka hisaab yahan nahi: payment status order (payments module) se dikhta hai.
const Invoice = sequelize.define(
  "Invoice",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    invoiceNumber: { type: DataTypes.STRING(20), allowNull: false }, // INV/26-27/00012
    financialYear: { type: DataTypes.STRING(7), allowNull: false }, // 2026-27
    sequence: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER }, // khaali: counter ka grahak bina app account
    status: { type: DataTypes.ENUM(...INVOICE_STATUSES), allowNull: false, defaultValue: "ISSUED" },
    invoiceDate: { type: DataTypes.DATEONLY, allowNull: false },
    orderNumber: { type: DataTypes.STRING(20), allowNull: false },
    orderDate: { type: DataTypes.DATE, allowNull: false },
    fulfillment: { type: DataTypes.STRING(20), allowNull: false },
    paymentMethod: { type: DataTypes.STRING(20), allowNull: false },
    seller: { type: DataTypes.JSONB, allowNull: false }, // { name, address, city, state, pincode, phone, email, gstNumber }
    buyer: { type: DataTypes.JSONB, allowNull: false }, // billing pata + email
    shippingAddress: { type: DataTypes.JSONB }, // sirf ghar delivery
    placeOfSupply: { type: DataTypes.STRING(100) },
    supplyType: { type: DataTypes.ENUM(...SUPPLY_TYPES), allowNull: false },
    subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    discountTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    taxableTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    cgstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    sgstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    igstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    deliveryCharge: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    grandTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    cancelledAt: { type: DataTypes.DATE },
    cancelReason: { type: DataTypes.STRING(500) },
  },
  {
    tableName: "invoices",
    underscored: true,
    indexes: [
      { unique: true, fields: ["order_id"] },
      { unique: true, fields: ["shop_id", "invoice_number"] },
      { fields: ["shop_id", "invoice_date"] },
      { fields: ["customer_id", "invoice_date"] },
    ],
  }
);

// RESTRICT: bill (GST ka record) chupchap na mite
Invoice.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
Invoice.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "RESTRICT" });
Invoice.belongsTo(User, { foreignKey: "customerId", as: "customer", onDelete: "RESTRICT" });

export default Invoice;
