import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { Shop } from "../../shops/index.js";
import { User } from "../../authentication/models/index.js";
import { Order } from "../../orders/index.js";
import { CATEGORIES, STATUSES, PRIORITIES } from "../config/complaint.options.js";

// Shikayat: kis shop ki, kis customer ki, kis order par (marzi se). Baatcheet: complaint_messages
// (internal = sirf staff ka note, customer ko nahi dikhta).
export const Complaint = sequelize.define(
  "Complaint",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    number: { type: DataTypes.STRING(20), unique: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    orderId: { type: DataTypes.INTEGER },
    category: { type: DataTypes.ENUM(...CATEGORIES), allowNull: false },
    subject: { type: DataTypes.STRING(150), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.ENUM(...STATUSES), allowNull: false, defaultValue: "OPEN" },
    priority: { type: DataTypes.ENUM(...PRIORITIES), allowNull: false, defaultValue: "MEDIUM" },
    resolvedAt: { type: DataTypes.DATE },
    closedAt: { type: DataTypes.DATE },
    lastActivityAt: { type: DataTypes.DATE },
  },
  { tableName: "complaints", underscored: true, indexes: [{ fields: ["shop_id", "status"] }, { fields: ["customer_id", "created_at"] }, { fields: ["status", "priority"] }] }
);

export const ComplaintMessage = sequelize.define(
  "ComplaintMessage",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    complaintId: { type: DataTypes.INTEGER, allowNull: false },
    authorId: { type: DataTypes.INTEGER },
    authorRole: { type: DataTypes.STRING(40) },
    message: { type: DataTypes.TEXT, allowNull: false },
    internal: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "complaint_messages", underscored: true, updatedAt: false, indexes: [{ fields: ["complaint_id", "created_at"] }] }
);

Complaint.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });
Complaint.belongsTo(User, { foreignKey: "customerId", as: "customer", onDelete: "CASCADE" });
Complaint.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "SET NULL" });
Complaint.hasMany(ComplaintMessage, { foreignKey: "complaintId", as: "messages" });
ComplaintMessage.belongsTo(Complaint, { foreignKey: "complaintId", as: "complaint", onDelete: "CASCADE" });
ComplaintMessage.belongsTo(User, { foreignKey: "authorId", as: "author", onDelete: "SET NULL" });
