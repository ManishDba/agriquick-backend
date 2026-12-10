import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize, authorizeAny } from "../../authentication/index.js";
import * as v from "../validations/access.validation.js";
import * as users from "../controllers/users.controller.js";
import * as roles from "../controllers/roles.controller.js";
import * as permissions from "../controllers/permissions.controller.js";

// /api/access/...  Sab routes par login zaroori.
// Permission (authorize) = route khol sakta hai ya nahi.
// Scope (service) = kiska data: shop admin sirf apni shop; roles/permissions badalna sirf platform.
const router = Router();
router.use(authenticate);

// ---- Users ----
router.get("/users", authorize("user.view"), validate(v.listUsersQueryValidator, "query"), users.list);
router.get("/users/options", authorizeAny("user.view", "user.manage"), users.options);
router.get("/users/:id", authorize("user.view"), validateId(), users.get);
router.post("/users", authorize("user.manage"), validate(v.createUserValidator), users.create);
router.patch("/users/:id", authorize("user.manage"), validateId(), validate(v.updateUserValidator), users.update);
router.patch(
  "/users/:id/status",
  authorize("user.manage"),
  validateId(),
  validate(v.userStatusValidator),
  users.updateStatus
);

// ---- Roles ----
router.get("/roles", authorize("role.manage"), roles.list);
router.get("/roles/:id", authorize("role.manage"), validateId(), roles.get);
router.post("/roles", authorize("role.manage"), validate(v.createRoleValidator), roles.create);
router.patch("/roles/:id", authorize("role.manage"), validateId(), validate(v.updateRoleValidator), roles.update);
router.put(
  "/roles/:id/permissions",
  authorize("role.manage"),
  validateId(),
  validate(v.rolePermissionsValidator),
  roles.setPermissions
);
router.delete("/roles/:id", authorize("role.manage"), validateId(), roles.remove);

// ---- Permissions ----
router.get("/permissions", authorize("role.manage"), permissions.list);
router.post("/permissions", authorize("role.manage"), validate(v.createPermissionValidator), permissions.create);
router.patch(
  "/permissions/:id",
  authorize("role.manage"),
  validateId(),
  validate(v.updatePermissionValidator),
  permissions.update
);
router.delete("/permissions/:id", authorize("role.manage"), validateId(), permissions.remove);

export default router;
