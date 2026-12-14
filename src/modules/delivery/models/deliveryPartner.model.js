import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import { AVAILABILITY, VERIFICATION, VEHICLE_TYPES } from "../config/delivery.options.js";

// Delivery partner ki EXTRA jaankari. Partner khud ek User hai (role DELIVERY_PARTNER, wahi OTP login):
// naam, mobile, email, shop, account status users table mein hi (dohraav nahi). Yahan: pata, photo,
// gaadi, availability, verification. Row na ho to defaults (access module se bane partner ke liye).
const DeliveryPartner = sequelize.define(
  "DeliveryPartner",
  {
    // Primary key par Sequelize apne aap FK nahi banata: saaf likha (user hata -> profile bhi)
    userId: { type: DataTypes.INTEGER, primaryKey: true, references: { model: "users", key: "id" }, onDelete: "CASCADE" },
    address: { type: DataTypes.STRING(255) },
    photoUrl: { type: DataTypes.STRING(500) },
    photoKey: { type: DataTypes.STRING(255) },
    vehicleType: { type: DataTypes.ENUM(...VEHICLE_TYPES) },
    vehicleNumber: { type: DataTypes.STRING(20) },
    licenseNumber: { type: DataTypes.STRING(20) },
    availability: { type: DataTypes.ENUM(...AVAILABILITY), allowNull: false, defaultValue: "OFFLINE" },
    verificationStatus: { type: DataTypes.ENUM(...VERIFICATION), allowNull: false, defaultValue: "PENDING" },
    verificationNote: { type: DataTypes.STRING(500) },
    verifiedAt: { type: DataTypes.DATE },
    verifiedBy: { type: DataTypes.INTEGER },
    availabilityChangedAt: { type: DataTypes.DATE },
    // Live GPS: partner ki apni sahmati (band karte hi purani location mita di jaati hai)
    locationSharing: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    locationConsentAt: { type: DataTypes.DATE },
  },
  { tableName: "delivery_partners", underscored: true, indexes: [{ fields: ["availability"] }, { fields: ["vehicle_number"] }] }
);

// sync({ alter }) primary key column par FK nahi jodta: na ho to yahan jodo (idempotent, db:setup ke waqt)
DeliveryPartner.addHook("afterSync", async () => {
  const [rows] = await sequelize.query(
    `SELECT 1 FROM pg_constraint WHERE conrelid = 'delivery_partners'::regclass AND contype = 'f' AND conname = 'delivery_partners_user_id_fkey'`
  );
  if (!rows.length) {
    await sequelize.query(
      `ALTER TABLE delivery_partners ADD CONSTRAINT delivery_partners_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE`
    );
  }
});

DeliveryPartner.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });
User.hasOne(DeliveryPartner, { foreignKey: "userId", as: "deliveryProfile" });
DeliveryPartner.belongsTo(User, { foreignKey: "verifiedBy", as: "verifier", onDelete: "SET NULL" });

export default DeliveryPartner;
