import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// Har suchna ka ek record (itihaas). Kisi bhi module se: sendNotification({ userId, event, data, link }).
//   inApp   -> bell / notification center mein dikhe (user ne app-raasta band kiya ho to false; bahar ke raaste deliveries mein)
//   content -> template se bana text dono bhashaon mein { en: { title, body }, hi: {...} } (UI apni bhasha chunta hai)
//   title / body -> user ki bhasha mein (purane records / fallback)
//   dedupeKey unique (khaali ho sakti hai): wahi suchna do baar nahi
const Notification = sequelize.define(
  "Notification",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    type: { type: DataTypes.STRING(60), allowNull: false }, // event, jaise assignment.new
    category: { type: DataTypes.STRING(20) }, // orders, payments, khata, delivery, security
    inApp: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    content: { type: DataTypes.JSONB },
    title: { type: DataTypes.STRING(200), allowNull: false },
    body: { type: DataTypes.STRING(500) },
    link: { type: DataTypes.STRING(300) }, // frontend ka raasta
    data: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    dedupeKey: { type: DataTypes.STRING(150) },
    readAt: { type: DataTypes.DATE },
  },
  {
    tableName: "notifications",
    underscored: true,
    updatedAt: false,
    indexes: [{ fields: ["user_id", "created_at"] }, { fields: ["user_id", "read_at"] }, { fields: ["user_id", "category"] }, { unique: true, fields: ["dedupe_key"] }],
  }
);

Notification.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });

export default Notification;
