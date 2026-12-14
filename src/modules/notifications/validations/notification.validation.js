import { pageParams } from "../../../core/validation.js";

export const listQuery = (data) => ({ value: { unreadOnly: data.unreadOnly === "true" || data.unreadOnly === "1", ...pageParams(data, { defaultLimit: 20, maxLimit: 50 }) }, errors: {} });
