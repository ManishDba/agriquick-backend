import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import { Order } from "../../orders/models/index.js";
import Shop from "../../shops/models/shop.model.js";
import { ASSIGNMENT_STATUSES, ACTIVE_ASSIGNMENT, DELIVERY_STATUSES, FAILURE_REASONS } from "../config/delivery.options.js";

// Order -> delivery partner ka har assignment (itihaas). Order wahi rehta hai (naya order record nahi);
// orders.deliveryPartnerId sirf "abhi kiske paas" ka pointer.
// Ek order par ek hi chalu (PENDING / ACCEPTED): partial unique index -> ek saath do assign bhi DB rok deta hai.
const OrderAssignment = sequelize.define(
  "OrderAssignment",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    partnerId: { type: DataTypes.INTEGER, allowNull: false },
    status: { type: DataTypes.ENUM(...ASSIGNMENT_STATUSES), allowNull: false, defaultValue: "PENDING" },
    assignedBy: { type: DataTypes.INTEGER },
    assignedAt: { type: DataTypes.DATE, allowNull: false },
    note: { type: DataTypes.STRING(300) },
    respondedAt: { type: DataTypes.DATE },
    rejectReason: { type: DataTypes.STRING(300) },
    cancelledAt: { type: DataTypes.DATE },
    cancelledBy: { type: DataTypes.INTEGER },
    cancelReason: { type: DataTypes.STRING(300) }, // reassigned / removed / order_cancelled / shop ki wajah
    completedAt: { type: DataTypes.DATE },
    // Tracking: raste ki baarik haalat (itihaas delivery_events mein)
    deliveryStatus: { type: DataTypes.ENUM(...DELIVERY_STATUSES), allowNull: false, defaultValue: "ASSIGNED" },
    deliveryStatusAt: { type: DataTypes.DATE },
    pickedUpAt: { type: DataTypes.DATE },
    failedAt: { type: DataTypes.DATE },
    failureReason: { type: DataTypes.ENUM(...FAILURE_REASONS) },
    failureNote: { type: DataTypes.STRING(500) },
    // Delivery OTP (customer partner ko batata hai): sirf encrypted (AES-GCM, OTP_SECRET se); pahunchne par mita diya
    otpCipher: { type: DataTypes.STRING(200) },
    otpAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    otpGeneratedAt: { type: DataTypes.DATE },
    otpSentAt: { type: DataTypes.DATE }, // aakhri baar customer ko SMS / email (partner ke "dobara bhejo" ka 30 sec niyam)
  },
  {
    tableName: "order_assignments",
    underscored: true,
    indexes: [
      { name: "order_assignments_one_active", unique: true, fields: ["order_id"], where: { status: ACTIVE_ASSIGNMENT } },
      { fields: ["partner_id", "status"] },
      { fields: ["shop_id", "created_at"] },
      { fields: ["order_id", "created_at"] },
    ],
  }
);

OrderAssignment.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "CASCADE" });
Order.hasMany(OrderAssignment, { foreignKey: "orderId", as: "assignments" });
OrderAssignment.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
OrderAssignment.belongsTo(User, { foreignKey: "partnerId", as: "partner", onDelete: "RESTRICT" });
OrderAssignment.belongsTo(User, { foreignKey: "assignedBy", as: "assigner", onDelete: "SET NULL" });
OrderAssignment.belongsTo(User, { foreignKey: "cancelledBy", as: "canceller", onDelete: "SET NULL" });

export default OrderAssignment;
