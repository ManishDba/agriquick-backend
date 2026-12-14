// Files (logo, product images...) save karne ka ek hi rasta. Driver .env se:
//   STORAGE_DRIVER=cloudinary  -> Cloudinary (CLOUDINARY_* chahiye)
//   STORAGE_DRIVER=local       -> backend ka uploads/ folder (/uploads/... par serve)
//   (khaali)                   -> Cloudinary set hai to wahi, warna local
// Har file ki "key" mein driver ka naam hota hai (cloudinary:... / local:...),
// isliye driver badalne ke baad bhi purani file sahi jagah se hat jaati hai.
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, unlink, readFile } from "node:fs/promises";
import path from "node:path";
import express from "express";
import { v2 as cloudinary } from "cloudinary";
import AppError from "./AppError.js";

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
// Private files (delivery proof jaise): kabhi static serve nahi; sirf API (pahunch jaanch ke baad) se
const PRIVATE_DIR = path.resolve(process.cwd(), process.env.PRIVATE_UPLOAD_DIR || "private-uploads");

const cloudinaryConfigured = () =>
  Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

export const storageDriver = () => {
  const wanted = (process.env.STORAGE_DRIVER || "").toLowerCase();
  if (wanted === "local" || wanted === "cloudinary") return wanted;
  return cloudinaryConfigured() ? "cloudinary" : "local";
};

const configureCloudinary = () =>
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });

const inside = (dir, key) => {
  const file = path.resolve(dir, key);
  return file.startsWith(dir + path.sep) ? file : null; // folder ke bahar kabhi nahi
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
      configureCloudinary();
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
  // ---- private: URL nahi, sirf server padhta hai ----
  plocal: {
    async save(buffer, { folder, ext }) {
      const key = `${folder}/${Date.now()}-${randomBytes(12).toString("hex")}.${ext}`;
      const file = inside(PRIVATE_DIR, key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, buffer, { mode: 0o600 });
      return { key };
    },
    async read(key) {
      const file = inside(PRIVATE_DIR, key);
      if (!file) throw new Error("bad key");
      return readFile(file);
    },
    async remove(key) {
      const file = inside(PRIVATE_DIR, key);
      if (file) await unlink(file).catch(() => {});
    },
  },
  // Cloudinary "authenticated": public URL se nahi khulti; server signed link se laata hai
  pcloudinary: {
    async save(buffer, { folder, ext }) {
      configureCloudinary();
      const result = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({ folder: `agriquick-private/${folder}`, resource_type: "image", type: "authenticated" }, (error, res) =>
          error ? reject(error) : resolve(res)
        );
        stream.end(buffer);
      });
      return { key: `${result.public_id}.${ext}` };
    },
    async read(key) {
      configureCloudinary();
      const dot = key.lastIndexOf(".");
      const url = cloudinary.utils.private_download_url(key.slice(0, dot), key.slice(dot + 1), { type: "authenticated", expires_at: Math.floor(Date.now() / 1000) + 60 });
      const res = await fetch(url);
      if (!res.ok) throw new Error(`cloudinary ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async remove(key) {
      configureCloudinary();
      await cloudinary.uploader.destroy(key.slice(0, key.lastIndexOf(".")), { type: "authenticated" }).catch(() => {});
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

/**
 * Private file save (delivery proof...): koi public URL nahi -> { key }. Padhna sirf readPrivateFile se,
 * jo API pahunch jaanchne ke baad bulati hai. Driver: Cloudinary ho to "authenticated", warna private-uploads/.
 */
export const savePrivateFile = async (buffer, { folder, ext }) => {
  const driver = storageDriver() === "cloudinary" ? "pcloudinary" : "plocal";
  try {
    const { key } = await drivers[driver].save(buffer, { folder, ext });
    return { key: `${driver}:${key}` };
  } catch (error) {
    console.error(`[storage] private upload failed (${folder}):`, error.message);
    throw new AppError("Could not upload the file. Please try again.", 502, { code: "UPLOAD_FAILED" });
  }
};

/** savePrivateFile wali key -> Buffer */
export const readPrivateFile = async (storedKey) => {
  const index = storedKey.indexOf(":");
  const driver = drivers[storedKey.slice(0, index)];
  if (!driver?.read) throw new AppError("File not found", 404, { code: "FILE_NOT_FOUND" });
  try {
    return await driver.read(storedKey.slice(index + 1));
  } catch (error) {
    console.error("[storage] private read failed:", error.message);
    throw new AppError("File not found", 404, { code: "FILE_NOT_FOUND" });
  }
};

/** saveFile / savePrivateFile wali key se file hatao (na mile to chupchap) */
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
