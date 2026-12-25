import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { SPELLED, fillers, normalizeText, synonyms } from "../config/searchWords.js";

// Grahak ki khoj (likhi ya boli, Hindi / Hinglish / English) -> catalog ke shabd.
//   "मुझे कपास का बीज चाहिए" -> [["cotton"], ["seed"]]     har samooh ka koi ek shabd product mein ho
//   "कोराजन"                  -> [["coragen"]]              naam aawaz se milaya (catalog ke asli shabdon se)

// ---------- Devanagari -> roman ----------
const CONSONANTS = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "ch", ज: "j", झ: "jh", ञ: "n", ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "f", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", ळ: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h",
};
const VOWELS = { अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri", ए: "e", ऐ: "e", ऑ: "o", ओ: "o", औ: "o", ऍ: "e" };
const MATRAS = { "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "e", "ॉ": "o", "ो": "o", "ौ": "o", "ॅ": "e" };
const VIRAMA = "्";

export const romanize = (word) => {
  const chars = [...normalizeText(word)];
  return chars
    .map((ch, i) => {
      if (CONSONANTS[ch]) {
        const next = chars[i + 1];
        const silent = next === undefined || next === VIRAMA || MATRAS[next]; // aakhri akshar ka "a" nahi bolte
        return CONSONANTS[ch] + (silent ? "" : "a");
      }
      if (ch === VIRAMA) return "";
      if (ch === "ं") return "n";
      return VOWELS[ch] ?? MATRAS[ch] ?? ch;
    })
    .join("");
};

// ---------- aawaz ----------
/** Ek jaisi aawaz = ek jaisa likha: "coragen" / "korajan" -> dono "k..r..g..n" */
const sound = (roman) =>
  roman
    .replace(/c(?=[eiy])/g, "s").replace(/ch/g, "#").replace(/ck|c|q/g, "k").replace(/x/g, "ks")
    .replace(/ph/g, "f").replace(/w/g, "v").replace(/[zj]/g, "g").replace(/([bdgkst])h/g, "$1")
    .replace(/([^aeiou])e$/, "$1") // "decide" ka aakhri e bolte nahi
    .replace(/(.)\1+/g, "$1");
const skeleton = (s) => s.replace(/[aeiouyh]/g, "");

const distance = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};

/** Catalog ke wo shabd jo sunne mein sabse paas hain (vyanjan wahi, swar thode alag) */
export const soundMatches = (word, vocabulary) => {
  const s = sound(romanize(word));
  const bones = skeleton(s);
  if (bones.length < 2) return [];
  let best = Math.floor(s.length * 0.45);
  let found = [];
  for (const candidate of vocabulary) {
    const c = sound(candidate);
    if (skeleton(c) !== bones) continue;
    const d = distance(s, c);
    if (d > best) continue;
    if (d < best) found = [];
    best = d;
    found.push(candidate);
  }
  return found;
};

// ---------- catalog ke shabd (thodi der yaad) ----------
const VOCABULARY_MS = 60_000;
let vocabulary = { words: [], expiresAt: 0 };

const loadVocabulary = async () => {
  if (Date.now() < vocabulary.expiresAt) return vocabulary.words;
  const rows = await sequelize.query(
    `SELECT name FROM products WHERE status = 'active' UNION SELECT name FROM brands WHERE status = 'active' UNION SELECT name FROM categories WHERE status = 'active'`,
    { type: QueryTypes.SELECT }
  );
  const words = [...new Set(rows.flatMap((r) => r.name.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)).filter((w) => w.length > 1))];
  vocabulary = { words, expiresAt: Date.now() + VOCABULARY_MS };
  return words;
};

/** Shuddh hissa (test ke liye alag): khoj + catalog ke shabd -> shabdon ke samooh. [] = kuch samajh nahi aaya */
export const termGroups = (search, words) => {
  let text = normalizeText(search);
  for (const [pattern, to] of SPELLED) text = text.replace(pattern, to);
  const tokens = text.split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w && !fillers.has(w));
  const inCatalog = (w) => words.some((v) => v.includes(w));

  const groups = [];
  for (const token of new Set(tokens)) {
    const known = synonyms.get(token)?.filter(inCatalog);
    if (known?.length) groups.push(known);
    else if (inCatalog(token)) groups.push([token]);
    else {
      const near = soundMatches(token, words);
      if (near.length) groups.push(near); // na mile to chhodo: ek anjaan shabd se poori khoj khaali na ho
    }
  }
  return groups;
};

export const searchTermGroups = async (search) => termGroups(search, await loadVocabulary());
