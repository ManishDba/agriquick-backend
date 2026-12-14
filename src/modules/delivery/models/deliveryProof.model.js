import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import { Order } from "../../orders/models/index.js";
import Shop from "../../shops/models/shop.model.js";
import OrderAssignment from "./orderAssignment.model.js";
import { RECEIVER_RELATIONS } from "../config/delivery.options.js";

// Delivery ka saboot: ek order par EK hi (unique orderId + assignmentId -> dohri confirmation DB bhi rokta hai).
// Kab (server ka samay), kisne diya (partner), kisne liya (receiver), OTP jaancha?, note, GPS (sirf partner ki sahmati se).
// Photos / signature: delivery_proof_files (private storage, sirf API se).
const DeliveryProof = sequelize.define(
  "DeliveryProof",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false, unique: "delivery_proofs_order_unique" },
    assignmentId: { type: DataTypes.INTEGER, allowNull: false, unique: "delivery_proofs_assignment_unique" },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    partnerId: { type: DataTypes.INTEGER, allowNull: false },
    otpVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    receiverName: { type: DataTypes.STRING(100), allowNull: false },
    receiverRelation: { type: DataTypes.ENUM(...RECEIVER_RELATIONS), allowNull: false },
    receiverPhone: { type: DataTypes.STRING(20) },
    note: { type: DataTypes.STRING(500) },
    deliveredAt: { type: DataTypes.DATE, allowNull: false },
    deviceTime: { type: DataTypes.DATE }, // partner ke phone ka samay (sirf jaankari; asli samay server ka)
    lat: { type: DataTypes.DECIMAL(9, 6) },
    lng: { type: DataTypes.DECIMAL(9, 6) },
    accuracy: { type: DataTypes.FLOAT },
    locationConsentAt: { type: DataTypes.DATE },
  },
  { tableName: "delivery_proofs", underscored: true, indexes: [{ fields: ["shop_id", "delivered_at"] }, { fields: ["partner_id"] }] }
);

DeliveryProof.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "CASCADE" });
Order.hasOne(DeliveryProof, { foreignKey: "orderId", as: "deliveryProof" });
DeliveryProof.belongsTo(OrderAssignment, { foreignKey: "assignmentId", as: "assignment", onDelete: "CASCADE" });
DeliveryProof.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
DeliveryProof.belongsTo(User, { foreignKey: "partnerId", as: "partner", onDelete: "RESTRICT" });

export default DeliveryProof;
