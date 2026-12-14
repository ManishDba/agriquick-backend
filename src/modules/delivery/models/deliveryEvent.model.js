import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import { Order } from "../../orders/models/index.js";
import OrderAssignment from "./orderAssignment.model.js";
import { DELIVERY_STATUSES, FAILURE_REASONS } from "../config/delivery.options.js";

// Delivery ki haalat ka itihaas: har badlaav ek row (kab, kisne, note / fail ki wajah, us waqt ki location).
// Sirf jodte hain, badalte / mitaate nahi.
const DeliveryEvent = sequelize.define(
  "DeliveryEvent",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    assignmentId: { type: DataTypes.INTEGER, allowNull: false },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    status: { type: DataTypes.ENUM(...DELIVERY_STATUSES), allowNull: false },
    note: { type: DataTypes.STRING(500) },
    reason: { type: DataTypes.ENUM(...FAILURE_REASONS) },
    actorId: { type: DataTypes.INTEGER },
    // Partner ki location (sirf jab woh share kar raha ho); customer ko nahi dikhti
    lat: { type: DataTypes.DECIMAL(9, 6) },
    lng: { type: DataTypes.DECIMAL(9, 6) },
  },
  { tableName: "delivery_events", underscored: true, updatedAt: false, indexes: [{ fields: ["order_id", "created_at"] }, { fields: ["assignment_id"] }] }
);

DeliveryEvent.belongsTo(OrderAssignment, { foreignKey: "assignmentId", as: "assignment", onDelete: "CASCADE" });
OrderAssignment.hasMany(DeliveryEvent, { foreignKey: "assignmentId", as: "events" });
DeliveryEvent.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "CASCADE" });
DeliveryEvent.belongsTo(User, { foreignKey: "actorId", as: "actor", onDelete: "SET NULL" });

export default DeliveryEvent;
