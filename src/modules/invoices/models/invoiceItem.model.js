import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Invoice from "./invoice.model.js";

// Invoice ki line: order line ki copy + GST ka CGST/SGST/IGST mein bantwara.
const InvoiceItem = sequelize.define(
  "InvoiceItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    invoiceId: { type: DataTypes.INTEGER, allowNull: false },
    lineNo: { type: DataTypes.INTEGER, allowNull: false },
    productName: { type: DataTypes.STRING(200), allowNull: false },
    variantName: { type: DataTypes.STRING(60), allowNull: false },
    sku: { type: DataTypes.STRING(50) },
    batches: { type: DataTypes.JSONB }, // counter bill: [{ batchNumber, expiryDate, quantity }] (bill par chhapta hai)
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    unitPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    taxInclusive: { type: DataTypes.BOOLEAN, allowNull: false },
    grossAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    discount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    taxableAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstRate: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
    cgstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    sgstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    igstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    lineTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  },
  { tableName: "invoice_items", underscored: true, updatedAt: false, indexes: [{ fields: ["invoice_id"] }] }
);

InvoiceItem.belongsTo(Invoice, { foreignKey: "invoiceId", as: "invoice", onDelete: "CASCADE" });
Invoice.hasMany(InvoiceItem, { foreignKey: "invoiceId", as: "items" });

export default InvoiceItem;
