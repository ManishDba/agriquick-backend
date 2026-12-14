import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// App ke andar ki suchna (bell). Kisi bhi module se: notify(userId, { type, data, link }).
// Text frontend type + data se user ki bhasha mein banata hai (title / body sirf English fallback).
//   dedupeKey unique (khaali ho sakti hai): wahi suchna do baar nahi
const Notification = sequelize.define(
  "Notification",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    type: { type: DataTypes.STRING(60), allowNull: false }, // jaise assignment.new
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
    indexes: [{ fields: ["user_id", "created_at"] }, { fields: ["user_id", "read_at"] }, { unique: true, fields: ["dedupe_key"] }],
  }
);

Notification.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });

export default Notification;
