// Kaunsa online payment gateway: .env PAYMENT_GATEWAY = razorpay | mock | off
// Na likha ho: development mein "mock", production mein band. Naya gateway = nayi file + yahan ek line.
import razorpay from "./razorpay.gateway.js";
import mock from "./mock.gateway.js";

const GATEWAYS = { razorpay, mock };

/** Chalu gateway ya null (online payment band) */
export const getGateway = () => {
  const production = process.env.NODE_ENV === "production";
  const name = (process.env.PAYMENT_GATEWAY || (production ? "off" : "mock")).toLowerCase();
  const gateway = GATEWAYS[name];
  if (!gateway || (gateway === mock && production) || !gateway.isConfigured()) return null;
  return gateway;
};
