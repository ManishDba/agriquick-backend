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
