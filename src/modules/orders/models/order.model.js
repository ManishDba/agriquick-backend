import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { User } from "../../authentication/models/index.js";
import { ORDER_STATUSES, FULFILLMENT_TYPES, PAYMENT_METHODS, PAYMENT_STATUSES } from "../config/order.options.js";

// Customer ka order (cart se bana). Naam/phone/pata/shop ka pata order ke waqt ki copy (snapshot):
// baad mein profile/shop badle to bhi bill aur itihaas wahi rahe.
//   requestId: frontend ka ek-baar ka id (checkout khulte hi). Wahi dobara aaye to naya order nahi (double click / retry).
//   stockDeducted: rakha hua stock asli bikri bana ya nahi (ek hi baar)
const Order = sequelize.define(
  "Order",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    orderNumber: { type: DataTypes.STRING(20), allowNull: false, unique: true }, // AQ-00012
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    requestId: { type: DataTypes.STRING(64) },
    status: { type: DataTypes.ENUM(...ORDER_STATUSES), allowNull: false, defaultValue: "PENDING" },
    fulfillment: { type: DataTypes.ENUM(...FULFILLMENT_TYPES), allowNull: false },
    paymentMethod: { type: DataTypes.ENUM(...PAYMENT_METHODS), allowNull: false, defaultValue: "cod" },
    paymentStatus: { type: DataTypes.ENUM(...PAYMENT_STATUSES), allowNull: false, defaultValue: "PENDING" },
    amountPaid: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // payments - refunds (payments module)
    contactName: { type: DataTypes.STRING(150), allowNull: false },
    contactPhone: { type: DataTypes.STRING(20), allowNull: false },
    billingAddress: { type: DataTypes.JSONB, allowNull: false }, // { name, phone, address, landmark, city, state, pincode }
    deliveryAddress: { type: DataTypes.JSONB }, // sirf delivery
    pickupAddress: { type: DataTypes.JSONB }, // sirf pickup: shop ka naam/pata/phone
    customerNote: { type: DataTypes.STRING(500) },
    itemCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    totalQuantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // daam x maatra
    discountTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    taxableTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    gstTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    deliveryCharge: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    grandTotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    stockDeducted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    deliveredAt: { type: DataTypes.DATE },
    cancelledAt: { type: DataTypes.DATE },
    cancelReason: { type: DataTypes.STRING(500) },
    cancelledBy: { type: DataTypes.INTEGER },
    deliveryPartnerId: { type: DataTypes.INTEGER }, // ghar delivery: kis partner ko diya (delivery module)
    assignedAt: { type: DataTypes.DATE },
  },
  {
    tableName: "orders",
    underscored: true,
    indexes: [
      { unique: true, fields: ["customer_id", "request_id"] },
      { fields: ["shop_id", "status"] },
      { fields: ["shop_id", "created_at"] },
      { fields: ["customer_id", "created_at"] },
      { fields: ["delivery_partner_id", "status"] },
    ],
  }
);

// RESTRICT: order ka hisaab (bikri, GST) chupchap na mite
Order.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
Order.belongsTo(User, { foreignKey: "customerId", as: "customer", onDelete: "RESTRICT" });
Order.belongsTo(User, { foreignKey: "cancelledBy", as: "canceller", onDelete: "SET NULL" });
Order.belongsTo(User, { foreignKey: "deliveryPartnerId", as: "deliveryPartner", onDelete: "RESTRICT" });

export default Order;
