import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";

// Categories (nested): parentId se ped (tree) banta hai.
//   shopId null -> global (SUPER_ADMIN, sab shops ko dikhti hai)
//   shopId 5    -> sirf us shop ki (SHOP_ADMIN). Global category ke andar bhi ban sakti hai.
const Category = sequelize.define(
  "Category",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    slug: { type: DataTypes.STRING(120), allowNull: false }, // URL ke liye; shop ke andar unique
    description: { type: DataTypes.STRING(500) },
    imageUrl: { type: DataTypes.STRING(500) },
    imageKey: { type: DataTypes.STRING(255) }, // storage mein file (hatane ke liye)
    parentId: { type: DataTypes.INTEGER, allowNull: true },
    shopId: { type: DataTypes.INTEGER, allowNull: true },
    status: { type: DataTypes.ENUM("active", "inactive"), allowNull: false, defaultValue: "active" },
    sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // chhota pehle
  },
  {
    tableName: "categories",
    underscored: true,
    indexes: [{ fields: ["shop_id"] }, { fields: ["parent_id"] }, { fields: ["status"] }],
  }
);

// RESTRICT: parent/shop delete ho to bachche chupchap global/root na ban jayen (pehle unhe hatao)
Category.belongsTo(Category, { foreignKey: "parentId", as: "parent", onDelete: "RESTRICT" });
Category.hasMany(Category, { foreignKey: "parentId", as: "children", onDelete: "RESTRICT" });
Category.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });

export default Category;
