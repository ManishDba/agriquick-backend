import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import DeliveryProof from "./deliveryProof.model.js";

// Proof ki files (photo / signature). fileKey = private storage ki key (koi public URL nahi).
const DeliveryProofFile = sequelize.define(
  "DeliveryProofFile",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    proofId: { type: DataTypes.INTEGER, allowNull: false },
    kind: { type: DataTypes.ENUM("photo", "signature"), allowNull: false },
    fileKey: { type: DataTypes.STRING(300), allowNull: false },
    ext: { type: DataTypes.STRING(5), allowNull: false },
    size: { type: DataTypes.INTEGER },
  },
  { tableName: "delivery_proof_files", underscored: true, updatedAt: false, indexes: [{ fields: ["proof_id"] }] }
);

DeliveryProofFile.belongsTo(DeliveryProof, { foreignKey: "proofId", as: "proof", onDelete: "CASCADE" });
DeliveryProof.hasMany(DeliveryProofFile, { foreignKey: "proofId", as: "files" });

export default DeliveryProofFile;
