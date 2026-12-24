import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { Supplier } from "../../suppliers/index.js";
import { User } from "../../authentication/models/index.js";
import { PO_STATUSES, PAYMENT_STATUSES } from "../config/purchase.options.js";

// Purchase order (supplier se maal mangwana). Daam GST ke bina; GST line par judta hai.
// Totals items se bante hain (service), yahan sirf save.
const PurchaseOrder = sequelize.define(
  "PurchaseOrder",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    poNumber: { type: DataTypes.STRING(20), unique: true }, // PO-00012 (id se)
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    supplierId: { type: DataTypes.INTEGER, allowNull: false },
    status: { type: DataTypes.ENUM(...PO_STATUSES), allowNull: false, defaultValue: "DRAFT" },
    purchaseDate: { type: DataTypes.DATEONLY, allowNull: false }, // order / kharid ki tareekh
    expectedDate: { type: DataTypes.DATEONLY },
    supplierInvoiceNo: { type: DataTypes.STRING(50) },
    supplierInvoiceDate: { type: DataTypes.DATEONLY },
    notes: { type: DataTypes.TEXT },
    subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // maatra x daam
    discountTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    taxableTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    gstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    grandTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    receivedValue: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // aaye maal ki keemat
    returnedValue: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // supplier ko wapas gaye maal ki keemat (returns module)
    amountPaid: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    paymentStatus: { type: DataTypes.ENUM(...PAYMENT_STATUSES), allowNull: false, defaultValue: "UNPAID" },
    orderedAt: { type: DataTypes.DATE },
    cancelledAt: { type: DataTypes.DATE },
    cancelReason: { type: DataTypes.STRING(300) },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "purchase_orders",
    underscored: true,
    indexes: [{ fields: ["shop_id", "status"] }, { fields: ["supplier_id"] }, { fields: ["purchase_date"] }],
  }
);

PurchaseOrder.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
PurchaseOrder.belongsTo(Supplier, { foreignKey: "supplierId", as: "supplier", onDelete: "RESTRICT" });
PurchaseOrder.belongsTo(User, { foreignKey: "createdBy", as: "creator", onDelete: "SET NULL" });

export default PurchaseOrder;
