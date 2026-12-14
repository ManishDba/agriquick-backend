import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// Admin ka badla hua sandesh (code ke default ke upar). key + raasta + bhasha ek hi baar.
//   active = false -> is suchna ke liye ye raasta band (jaise order confirm par SMS nahi)
//   Row hatao -> wapas code ka default.
const NotificationTemplate = sequelize.define(
  "NotificationTemplate",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    key: { type: DataTypes.STRING(80), allowNull: false }, // jaise delivery.status.ARRIVING
    channel: { type: DataTypes.STRING(12), allowNull: false },
    locale: { type: DataTypes.STRING(5), allowNull: false },
    title: { type: DataTypes.STRING(200), allowNull: false },
    body: { type: DataTypes.TEXT, allowNull: false },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    updatedBy: { type: DataTypes.INTEGER },
  },
  { tableName: "notification_templates", underscored: true, indexes: [{ unique: true, fields: ["key", "channel", "locale"] }] }
);

NotificationTemplate.belongsTo(User, { foreignKey: "updatedBy", as: "editor", onDelete: "SET NULL" });

export default NotificationTemplate;
