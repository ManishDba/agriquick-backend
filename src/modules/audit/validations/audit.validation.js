// Audit validators: (data) => { value, errors }
import { str, parseDate, optionalId, isId, pageParams } from "../../../core/validation.js";
import { ACTIONS, MODULES } from "../config/audit.options.js";

export const listQuery = (data) => {
  const errors = {};
  const action = str(data.action) || null;
  if (action && !ACTIONS.includes(action)) errors.action = "ACTION_INVALID";
  const module = str(data.module) || null;
  if (module && !MODULES.includes(module)) errors.module = "MODULE_INVALID";
  const from = data.from ? parseDate(data.from) : null;
  const to = data.to ? parseDate(data.to) : null;
  if (data.from && !from) errors.from = "DATE_INVALID";
  if (data.to && !to) errors.to = "DATE_INVALID";
  if (from && to && from > to) errors.from = "RANGE_INVALID";
  const ids = {};
  for (const k of ["shopId", "userId"]) {
    ids[k] = optionalId(data[k]);
    if (ids[k] !== null && !isId(ids[k])) errors[k] = "INVALID_ID";
  }
  const entity = str(data.entity).slice(0, 50) || null;
  if (entity && !/^[A-Za-z]+$/.test(entity)) errors.entity = "ENTITY_INVALID";
  return {
    value: { action, module, from, to, ...ids, entity, recordId: str(data.recordId).slice(0, 50) || null, search: str(data.search).slice(0, 100) || null, ...pageParams(data, { defaultLimit: 25, maxLimit: 100 }) },
    errors,
  };
};

export const exportQuery = (data) => {
  const { value, errors } = listQuery(data);
  const format = str(data.format) || "csv";
  if (!["csv", "pdf"].includes(format)) errors.format = "FORMAT_INVALID";
  return { value: { ...value, format }, errors };
};
