import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// User ki apni dashboard banawat: widgets ka kram + dikhe / chhupe + size. Row na ho = default (config).
//   widgets: [{ key, visible, size }]
const DashboardLayout = sequelize.define(
  "DashboardLayout",
  {
    userId: { type: DataTypes.INTEGER, primaryKey: true },
    dashboard: { type: DataTypes.STRING(20), allowNull: false },
    widgets: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  {
    tableName: "dashboard_layouts",
    underscored: true,
    hooks: {
      // PK hi FK (userId): sync alter FK nahi jodta -> yahan (dobara chalane par kuch nahi)
      afterSync: async () => {
        await sequelize.query(`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_layouts_user_id_fkey') THEN
            ALTER TABLE dashboard_layouts ADD CONSTRAINT dashboard_layouts_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
          END IF; END $$;`);
      },
    },
  }
);

DashboardLayout.belongsTo(User, { foreignKey: "userId", as: "user", constraints: false });

export default DashboardLayout;
