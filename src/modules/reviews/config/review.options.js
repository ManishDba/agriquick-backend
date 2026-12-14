// Reviews & ratings ke niyam (ek jagah)
export const RATINGS = [1, 2, 3, 4, 5];
export const REVIEW_STATUSES = ["PUBLISHED", "HIDDEN"]; // HIDDEN = super admin ne chhupaya (sirf likhne wala dekhta hai)
// Review sirf poore hue (pahunche / liye gaye) order par
export const REVIEWABLE_ORDER_STATUSES = ["DELIVERED"];
export const HIDE_REASONS = ["ABUSIVE", "SPAM", "IRRELEVANT", "PERSONAL_INFO", "OTHER"];
export const SORTS = ["newest", "oldest", "highest", "lowest"];
export const MANAGE_SORTS = [...SORTS, "unreplied"];
export const LIMITS = { title: 120, comment: 2000, reply: 1000, note: 300, images: 3 };
