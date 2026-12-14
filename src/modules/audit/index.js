import router from "./routes/audit.routes.js";
import { AuditLog } from "./models/index.js";
import { installAuditHooks, recordAudit, sanitize } from "./services/audit.service.js";

// Activity & Audit Logs: /api/audit (sirf padhna). Likhna apne aap:
//   - AUDITED_MODELS ke create / update / delete (Sequelize hooks, purane + naye value, usi transaction mein)
//   - login / login fail / logout (authentication: recordAudit)
// Kaun / IP / raasta: request context. Password / OTP / token / card kabhi nahi; payment reference masked.
// Logs badal / mit nahi sakte (model hooks + DB trigger). Band: FEATURE_AUDIT=false (tab likhna bhi band).
import { isFeatureEnabled } from "../../config/features.js";

if (isFeatureEnabled("audit")) installAuditHooks();

export { AuditLog, recordAudit, sanitize };

export default {
  name: "audit",
  basePath: "audit",
  router,
  alwaysEnabled: false,
};
