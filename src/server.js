import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { connectDatabase } from "./config/db.js";
import { loadModules } from "./core/moduleLoader.js";
import shopContext from "./middlewares/shopContext.js";
import { mountUploads } from "./core/storage.js";
import { notFound, errorHandler } from "./middlewares/errorHandler.js";

const app = express();
const PORT = process.env.PORT || 5000;

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true, // login cookie ke liye
  })
);
// rawBody: payment gateway webhook ka signature asli bytes par jaancha jata hai (payments module)
app.use(
  express.json({
    verify: (req, res, buf) => {
      if (req.originalUrl.startsWith("/api/payments/webhook")) req.rawBody = buf;
    },
  })
);
app.use(cookieParser());
app.use(shopContext);

// Local storage wali files (logo...). Cloudinary par ho to ye khaali rehta hai.
mountUploads(app);

app.get("/", (req, res) => {
  res.json({ message: "AgriQuick API is running" });
});

// Saare enabled modules yahan apne aap lag jaate hain
const enabledModules = loadModules(app);

// Frontend ko pata chale ki kaunse features chalu hain
app.get("/api/modules", (req, res) => {
  res.json({ success: true, modules: enabledModules });
});

app.use(notFound);
app.use(errorHandler);

await connectDatabase();

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
