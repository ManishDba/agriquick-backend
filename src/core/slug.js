// URL wala naam: "Kisan Kendra, Pune" -> "kisan-kendra-pune"
// Hindi/doosre akshar hat jaate hain; kuch na bache to fallback.
export const slugify = (text, fallback = "item") =>
  String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100) || fallback;

/**
 * Unique slug: pehle se ho to -2, -3...
 *   exists(slug) -> Promise<boolean>  (module apni table/scope mein dekhta hai)
 */
export const uniqueSlug = async (text, exists, fallback) => {
  const base = slugify(text, fallback);
  for (let n = 1; ; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await exists(slug))) return slug;
  }
};
