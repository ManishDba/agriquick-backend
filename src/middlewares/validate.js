import AppError from "../core/AppError.js";

// Common validation middleware (sab modules ke liye).
// validator(data) -> { value, errors }   errors = { field: "ERROR_CODE" }
//   router.post("/", validate(myValidator), controller)
// Field errors codes hain (jaise EMAIL_INVALID) taaki frontend Hindi/English mein dikha sake.

const validate =
  (validator, source = "body") =>
  (req, res, next) => {
    const { value, errors } = validator(req[source] || {});
    if (errors && Object.keys(errors).length) {
      const [field, code] = Object.entries(errors)[0];
      const err = new AppError(`Invalid ${field}`, 400, { code: code || "VALIDATION_ERROR" });
      err.details = errors;
      throw err;
    }
    req.validated = value;
    next();
  };

/**
 * URL ka :id sahi number ho (warna 400, database tak galat value na jaye)
 *   router.get("/:id", validateId(), controller)   -> req.params.id = 12 (number)
 */
export const validateId =
  (param = "id") =>
  (req, res, next) => {
    const id = Number(req.params[param]);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
      const err = new AppError(`Invalid ${param}`, 400, { code: "INVALID_ID" });
      err.details = { [param]: "INVALID_ID" };
      throw err;
    }
    req.params[param] = id;
    next();
  };

export default validate;
