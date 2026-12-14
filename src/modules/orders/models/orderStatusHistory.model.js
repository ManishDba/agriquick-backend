import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Order from "./order.model.js";
import { User } from "../../authentication/models/index.js";
import { ORDER_STATUSES } from "../config/order.options.js";

// Order ki har haalat (kabhi badli/mitayi nahi jati): kab, kis se kis par, kisne, note.
// Tracking screen yahi dikhati hai.
const OrderStatusHistory = sequelize.define(
  "OrderStatusHistory",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    fromStatus: { type: DataTypes.ENUM(...ORDER_STATUSES) }, // pehli entry (order bana) mein khaali
    toStatus: { type: DataTypes.ENUM(...ORDER_STATUSES), allowNull: false },
    note: { type: DataTypes.STRING(500) },
    changedBy: { type: DataTypes.INTEGER },
  },
  { tableName: "order_status_history", underscored: true, updatedAt: false, indexes: [{ fields: ["order_id", "created_at"] }] }
);

OrderStatusHistory.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "CASCADE" });
Order.hasMany(OrderStatusHistory, { foreignKey: "orderId", as: "history" });
OrderStatusHistory.belongsTo(User, { foreignKey: "changedBy", as: "user", onDelete: "SET NULL" });

export default OrderStatusHistory;
