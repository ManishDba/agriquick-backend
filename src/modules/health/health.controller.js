import { checkDatabase } from "./health.service.js";

// Controller = request lo, service ko bulao, response bhejo
export const getHealth = async (req, res) => {
  const result = await checkDatabase();
  const ok = result.db === "connected";

  res.status(ok ? 200 : 500).json({
    success: ok,
    status: ok ? "ok" : "error",
    shopId: req.shopId,
    ...result,
  });
};
