import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { Order } from "../../orders/models/index.js";

// Customer ki apni marzi se di hui ghar ki GPS location (drop pin), ek order par ek.
// Customer kabhi bhi hata sakta hai; order khatam hone ke baad apne aap mit jaati hai.
const DropLocation = sequelize.define(
  "DropLocation",
  {
    orderId: { type: DataTypes.INTEGER, primaryKey: true, references: { model: "orders", key: "id" }, onDelete: "CASCADE" },
    lat: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    lng: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    accuracy: { type: DataTypes.FLOAT },
    consentAt: { type: DataTypes.DATE, allowNull: false },
  },
  { tableName: "delivery_drop_locations", underscored: true }
);

// Primary key par sync FK nahi jodta (delivery_partners jaisa): na ho to jodo
DropLocation.addHook("afterSync", async () => {
  const [rows] = await sequelize.query(
    `SELECT 1 FROM pg_constraint WHERE conrelid = 'delivery_drop_locations'::regclass AND contype = 'f' AND conname = 'delivery_drop_locations_order_id_fkey'`
  );
  if (!rows.length) {
    await sequelize.query(
      `ALTER TABLE delivery_drop_locations ADD CONSTRAINT delivery_drop_locations_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE`
    );
  }
});

DropLocation.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "CASCADE" });

export default DropLocation;
