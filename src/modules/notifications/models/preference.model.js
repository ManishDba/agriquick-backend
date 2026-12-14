import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// User ki pasand: kis shreni ki suchna kis raaste par. Row na ho = sab chalu (default).
//   channels: { orders: { IN_APP: true, EMAIL: true, SMS: false, WHATSAPP: true }, ... }
// Bhasha User.language se (ek hi jagah).
const NotificationPreference = sequelize.define(
  "NotificationPreference",
  {
    userId: { type: DataTypes.INTEGER, primaryKey: true },
    channels: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  },
  {
    tableName: "notification_preferences",
    underscored: true,
    hooks: {
      // PK hi FK (userId): sync alter FK nahi jodta -> yahan jodo (dobara chalane par kuch nahi)
      afterSync: async () => {
        await sequelize.query(`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_preferences_user_id_fkey') THEN
            ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
          END IF; END $$;`);
      },
    },
  }
);

NotificationPreference.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE", constraints: false });

export default NotificationPreference;
