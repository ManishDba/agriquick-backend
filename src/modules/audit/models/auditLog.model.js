import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { ACTIONS } from "../config/audit.options.js";

// Audit log: sirf jodna. Badalna / mitana NAHI - model hooks rokte hain aur DB trigger bhi (seedha SQL se bhi nahi).
// User / shop par FK nahi (user hat jaye to bhi itihaas rahe); naam / role us waqt ka snapshot.
const AuditLog = sequelize.define(
  "AuditLog",
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER },
    userName: { type: DataTypes.STRING(150) },
    role: { type: DataTypes.STRING(40) },
    shopId: { type: DataTypes.INTEGER },
    action: { type: DataTypes.ENUM(...ACTIONS), allowNull: false },
    operation: { type: DataTypes.STRING(20) }, // create / update / delete / bulk_update / login...
    module: { type: DataTypes.STRING(30), allowNull: false },
    entity: { type: DataTypes.STRING(50) }, // model ka naam
    recordId: { type: DataTypes.STRING(50) },
    summary: { type: DataTypes.STRING(300) },
    oldValues: { type: DataTypes.JSONB },
    newValues: { type: DataTypes.JSONB },
    changedFields: { type: DataTypes.JSONB },
    ip: { type: DataTypes.STRING(64) },
    userAgent: { type: DataTypes.STRING(200) },
    method: { type: DataTypes.STRING(10) },
    path: { type: DataTypes.STRING(200) },
    requestId: { type: DataTypes.STRING(40) },
  },
  {
    tableName: "audit_logs",
    underscored: true,
    updatedAt: false,
    indexes: [{ fields: ["created_at"] }, { fields: ["shop_id", "created_at"] }, { fields: ["user_id", "created_at"] }, { fields: ["action"] }, { fields: ["module"] }, { fields: ["entity", "record_id"] }],
    hooks: {
      // DB trigger: UPDATE / DELETE mana (sirf test safai: SET LOCAL agriquick.audit_purge = 'on')
      afterSync: async () => {
        await sequelize.query(`
          CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
          BEGIN
            IF TG_OP = 'DELETE' AND current_setting('agriquick.audit_purge', true) = 'on' THEN RETURN OLD; END IF;
            RAISE EXCEPTION 'audit_logs are append-only';
          END; $$ LANGUAGE plpgsql;
          DROP TRIGGER IF EXISTS audit_logs_no_change ON audit_logs;
          CREATE TRIGGER audit_logs_no_change BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();`);
      },
    },
  }
);

const immutable = () => {
  throw new AppError("Audit logs cannot be changed", 403, { code: "AUDIT_LOG_IMMUTABLE" });
};
AuditLog.addHook("beforeUpdate", immutable);
AuditLog.addHook("beforeDestroy", immutable);
AuditLog.addHook("beforeBulkUpdate", immutable);
AuditLog.addHook("beforeBulkDestroy", immutable);

export default AuditLog;
