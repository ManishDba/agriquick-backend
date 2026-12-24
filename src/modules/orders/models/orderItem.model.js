import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Order from "./order.model.js";
import { Product, ProductVariant } from "../../products/models/index.js";

// Order ki line: product/pack ki copy (naam, SKU, daam, GST) order ke waqt jaisi.
// product/variant id sirf link (stock ke liye); pack hat jaye to bhi line (copy) bachi rahe.
const OrderItem = sequelize.define(
  "OrderItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    productId: { type: DataTypes.INTEGER },
    variantId: { type: DataTypes.INTEGER },
    productName: { type: DataTypes.STRING(200), allowNull: false },
    variantName: { type: DataTypes.STRING(60), allowNull: false },
    sku: { type: DataTypes.STRING(50) },
    unit: { type: DataTypes.STRING(20) },
    image: { type: DataTypes.STRING(500) },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    unitPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    gstRate: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    taxInclusive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    grossAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false }, // daam x maatra
    discount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    taxableAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    gstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    batches: { type: DataTypes.JSONB }, // nikla maal kis batch ka: [{ batchId, batchNumber, expiryDate, quantity }]
    lineTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  },
  { tableName: "order_items", underscored: true, indexes: [{ fields: ["order_id"] }, { fields: ["variant_id"] }] }
);

OrderItem.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "CASCADE" });
Order.hasMany(OrderItem, { foreignKey: "orderId", as: "items" });
OrderItem.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "SET NULL" });
OrderItem.belongsTo(ProductVariant, { foreignKey: "variantId", as: "variant", onDelete: "SET NULL" });

export default OrderItem;
