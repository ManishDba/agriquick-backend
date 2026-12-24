import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import StockItem from "./stockItem.model.js";
import StockBatch from "./stockBatch.model.js";
import { User } from "../../authentication/models/index.js";
import { MOVEMENT_TYPES, ALL_REASONS } from "../config/inventory.options.js";

// Stock ka har badlaav (kabhi badla/mitaya nahi jata): kab, kitna, pehle/baad, kyun, kisne.
// Aage purchases/orders module referenceType/referenceId ke saath entry daalenge.
const StockMovement = sequelize.define(
  "StockMovement",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    stockItemId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    batchId: { type: DataTypes.INTEGER }, // kis batch ka (khaali: bina batch ka maal)
    batchQuantityAfter: { type: DataTypes.DECIMAL(14, 3) }, // us batch mein iske baad kitna
    type: { type: DataTypes.ENUM(...MOVEMENT_TYPES), allowNull: false },
    reason: { type: DataTypes.ENUM(...ALL_REASONS), allowNull: false },
    quantityChange: { type: DataTypes.DECIMAL(14, 3), allowNull: false }, // + ya -
    quantityBefore: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
    quantityAfter: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
    movementDate: { type: DataTypes.DATEONLY, allowNull: false }, // asal mein kab hua (darj aaj ho sakta hai)
    note: { type: DataTypes.STRING(500) },
    referenceType: { type: DataTypes.STRING(50) }, // jaise "purchase_order", "order"
    referenceId: { type: DataTypes.INTEGER },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "stock_movements",
    underscored: true,
    updatedAt: false, // itihaas badalta nahi
    indexes: [{ fields: ["shop_id", "created_at"] }, { fields: ["variant_id"] }, { fields: ["batch_id"] }, { fields: ["reference_type", "reference_id"] }],
  }
);

StockMovement.belongsTo(StockItem, { foreignKey: "stockItemId", as: "stockItem", onDelete: "RESTRICT" });
StockMovement.belongsTo(StockBatch, { foreignKey: "batchId", as: "batch", onDelete: "RESTRICT" });
StockMovement.belongsTo(User, { foreignKey: "createdBy", as: "user", onDelete: "SET NULL" });

export default StockMovement;
