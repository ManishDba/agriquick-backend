import router from "./routes/complaint.routes.js";
import { Complaint, ComplaintMessage } from "./models/index.js";
import { complaintCounts, listComplaints } from "./services/complaint.service.js";

// Customer complaints / support: /api/complaints. Band: FEATURE_COMPLAINTS=false
export { Complaint, ComplaintMessage, complaintCounts, listComplaints };

export default { name: "complaints", basePath: "complaints", router, alwaysEnabled: false };
