import { healthInfo } from "./health.service.js";

// GET /api/health        - poori jaankari (status, db, uptime, version); DB band -> 503
// GET /api/health/live   - process zinda hai? (hamesha 200, DB nahi dekhta) - container liveness
export const getHealth = async (req, res) => {
  const info = await healthInfo();
  res.set("Cache-Control", "no-store");
  res.status(info.status === "ok" ? 200 : 503).json({ success: info.status === "ok", shopId: req.shopId, ...info });
};

export const getLive = (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ success: true, status: "alive", uptimeSec: Math.round(process.uptime()) });
};
