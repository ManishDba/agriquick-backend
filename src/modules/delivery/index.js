import router from "./routes/delivery.routes.js";
import { DeliveryPartner, OrderAssignment, DeliveryEvent, DeliveryLocation, DropLocation, DeliveryProof, DeliveryProofFile } from "./models/index.js";
import { onOrderFinished, backfillAssignments } from "./services/assignment.service.js";
import { onOrderStatusFromShop, purgeLocations, backfillDeliveryStatus } from "./services/tracking.service.js";
import { onOrderStatusChange } from "../orders/index.js";
import { isFeatureEnabled } from "../../config/features.js";

// Delivery Partner Management: /api/delivery
// Partner = User (role DELIVERY_PARTNER, access module se bana / badla); extra jaankari DeliveryPartner mein.
// Order assignment: OrderAssignment (PENDING -> ACCEPTED / REJECTED, CANCELLED, COMPLETED), partner ko suchna.
// Order pahuncha -> assignment COMPLETED; cancel -> CANCELLED + suchna; partner free (usi transaction mein).
// Tracking: ASSIGNED -> ACCEPTED -> PICKED_UP -> IN_TRANSIT -> ARRIVING -> DELIVERED / FAILED (itihaas delivery_events),
// live GPS sirf partner ki sahmati se (24 ghante baad mit jaati), customer ki ghar-location apni marzi se.
// Band: FEATURE_DELIVERY=false
onOrderStatusChange(async ({ order, to, actor }, { transaction }) => {
  if (!isFeatureEnabled("delivery") || !order.deliveryPartnerId) return;
  await onOrderStatusFromShop(order, to, actor, transaction); // shop ne seedha nikala / pahunchaya -> delivery haalat bhi
  if (to === "DELIVERED" || to === "CANCELLED") await onOrderFinished(order, to, actor, transaction);
});

export { DeliveryPartner, OrderAssignment, DeliveryEvent, DeliveryLocation, DropLocation, DeliveryProof, DeliveryProofFile };

const HOUR = 3_600_000;
const purge = () => purgeLocations().catch((err) => console.error("[delivery] location purge failed:", err.message));

export default {
  name: "delivery",
  basePath: "delivery",
  router,
  alwaysEnabled: false,
  /** Server chalu: purane seedhe-assign (bina assignment row) chal rahe orders ka ACCEPTED record */
  start: () => {
    backfillAssignments()
      .then((n) => n && console.log(`[delivery] ${n} purane assignment records banaye`))
      .then(() => backfillDeliveryStatus())
      .then((n) => n && console.log(`[delivery] ${n} assignments ki delivery haalat bhari`))
      .catch((err) => console.error("[delivery] backfill failed:", err.message));
    purge();
    setInterval(purge, HOUR).unref(); // purani GPS location mitao
  },
};
