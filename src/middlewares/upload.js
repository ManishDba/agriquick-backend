import multer from "multer";
import AppError from "../core/AppError.js";

// Image upload (sab modules ke liye). File memory mein aati hai, phir core/storage save karta hai.
//   router.post("/:id/logo", imageUpload("logo"), controller)   -> req.image = { buffer, ext }
// Sirf PNG / JPG / WebP. Asli file ke shuru ke bytes jaanche jaate hain (naam/mimetype par bharosa nahi).
// SVG nahi (usme script chhupi ho sakti hai).

const maxMb = () => Number(process.env.UPLOAD_MAX_IMAGE_MB) || 2;

const detectImage = (buf) => {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") return "png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
};

export const imageUpload = (field) => {
  const parser = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMb() * 1024 * 1024, files: 1, fields: 5 },
  }).single(field);

  return (req, res, next) => {
    parser(req, res, (err) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return next(new AppError("File is too large", 400, { code: "FILE_TOO_LARGE", params: { mb: maxMb() } }));
        }
        return next(new AppError("Invalid upload", 400, { code: "FILE_INVALID" }));
      }
      if (!req.file) return next(new AppError("Please choose an image", 400, { code: "FILE_REQUIRED" }));

      const ext = detectImage(req.file.buffer);
      if (!ext) return next(new AppError("Only PNG, JPG or WebP images", 400, { code: "FILE_TYPE_INVALID" }));
      req.image = { buffer: req.file.buffer, ext };
      next();
    });
  };
};

/**
 * Kai images + text fields ek form mein (multipart). Sab images optional; zaroori hai ya nahi, validator / service tay kare.
 *   router.post("/x", imagesUpload([{ name: "photos", maxCount: 3 }, { name: "signature", maxCount: 1 }]), ...)
 *   -> req.images = { photos: [{ buffer, ext, size }], signature: [...] }, text fields req.body mein (validate() wahi padhta hai)
 */
export const imagesUpload = (fields, { maxFields = 20 } = {}) => {
  const parser = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMb() * 1024 * 1024, files: fields.reduce((n, f) => n + f.maxCount, 0), fields: maxFields, fieldSize: 64 * 1024 },
  }).fields(fields);

  return (req, res, next) => {
    parser(req, res, (err) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") return next(new AppError("File is too large", 400, { code: "FILE_TOO_LARGE", params: { mb: maxMb() } }));
        if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") return next(new AppError("Too many files", 400, { code: "FILE_TOO_MANY" }));
        return next(new AppError("Invalid upload", 400, { code: "FILE_INVALID" }));
      }
      const images = {};
      for (const { name } of fields) {
        images[name] = [];
        for (const file of req.files?.[name] || []) {
          const ext = detectImage(file.buffer);
          if (!ext) return next(new AppError("Only PNG, JPG or WebP images", 400, { code: "FILE_TYPE_INVALID", params: { field: name } }));
          images[name].push({ buffer: file.buffer, ext, size: file.size });
        }
      }
      req.images = images;
      req.body = req.body || {};
      next();
    });
  };
};
