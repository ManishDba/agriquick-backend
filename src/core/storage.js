// Files (logo, product images...) save karne ka ek hi rasta. Driver .env se:
//   STORAGE_DRIVER=cloudinary  -> Cloudinary (CLOUDINARY_* chahiye)
//   STORAGE_DRIVER=local       -> backend ka uploads/ folder (/uploads/... par serve)
//   (khaali)                   -> Cloudinary set hai to wahi, warna local
// Har file ki "key" mein driver ka naam hota hai (cloudinary:... / local:...),
// isliye driver badalne ke baad bhi purani file sahi jagah se hat jaati hai.
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import express from "express";
import { v2 as cloudinary } from "cloudinary";
import AppError from "./AppError.js";

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");

const cloudinaryConfigured = () =>
  Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

export const storageDriver = () => {
  const wanted = (process.env.STORAGE_DRIVER || "").toLowerCase();
  if (wanted === "local" || wanted === "cloudinary") return wanted;
  return cloudinaryConfigured() ? "cloudinary" : "local";
};

const drivers = {
  local: {
    async save(buffer, { folder, ext }) {
      const name = `${Date.now()}-${randomBytes(8).toString("hex")}.${ext}`;
      const dir = path.join(UPLOAD_DIR, folder);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, name), buffer);
      const base = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 5000}`;
      return { url: `${base}/uploads/${folder}/${name}`, key: `${folder}/${name}` };
    },
    async remove(key) {
      const file = path.resolve(UPLOAD_DIR, key);
      if (!file.startsWith(UPLOAD_DIR + path.sep)) return; // uploads/ ke bahar kabhi nahi
      await unlink(file).catch(() => {});
    },
  },
  cloudinary: {
    async save(buffer, { folder }) {
      cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
        secure: true,
      });
      const result = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { folder: `agriquick/${folder}`, resource_type: "image" },
          (error, res) => (error ? reject(error) : resolve(res))
        );
        stream.end(buffer);
      });
      return { url: result.secure_url, key: result.public_id };
    },
    async remove(key) {
      await cloudinary.uploader.destroy(key).catch(() => {});
    },
  },
};

/** buffer save karo -> { url, key }   folder jaise "shops/logos", ext jaise "png" */
export const saveFile = async (buffer, { folder, ext }) => {
  const driver = storageDriver();
  const { url, key } = await drivers[driver].save(buffer, { folder, ext });
  return { url, key: `${driver}:${key}` };
};

/**
 * Upload middleware (req.image = { buffer, ext }) wali image save karo.
 * Storage fail ho to user ko saaf error (502 UPLOAD_FAILED), asli wajah server log mein.
 */
export const saveImage = (image, folder) =>
  saveFile(image.buffer, { folder, ext: image.ext }).catch((error) => {
    console.error(`[storage] upload failed (${folder}):`, error.message);
    throw new AppError("Could not upload the image. Please try again.", 502, { code: "UPLOAD_FAILED" });
  });

/** saveFile wali key se file hatao (na mile to chupchap) */
export const removeFile = async (storedKey) => {
  if (!storedKey) return;
  const index = storedKey.indexOf(":");
  const driver = storedKey.slice(0, index);
  if (drivers[driver]) await drivers[driver].remove(storedKey.slice(index + 1));
};

/** Local driver ki files /uploads par dikhao (server.js) */
export const mountUploads = (app) => {
  app.use("/uploads", express.static(UPLOAD_DIR, { fallthrough: false, index: false, dotfiles: "deny" }));
};
