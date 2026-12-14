import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import { NotificationPreference } from "../models/index.js";
import { CATEGORIES, CATEGORY_KEYS, CHANNELS, enabledChannels } from "../config/notification.options.js";
import { getChannelProvider } from "../providers/index.js";

// User ki pasand: shreni x raasta. Row na ho / key na ho = chalu. Zaroori shreni (security) hamesha chalu.

/** { orders: { IN_APP: true, ... }, ... } (saved + default) */
const merge = (saved = {}) =>
  Object.fromEntries(
    CATEGORY_KEYS.map((cat) => [cat, Object.fromEntries(CHANNELS.map((ch) => [ch, CATEGORIES[cat].mandatory ? true : saved?.[cat]?.[ch] !== false]))])
  );

export const userChannels = async (userId, transaction) => {
  const row = await NotificationPreference.findByPk(userId, { transaction });
  return merge(row?.channels);
};

/** Is shreni + raaste par bhejna chalu? (shreni na ho, jaise purani suchna: chalu) */
export const isAllowed = (prefs, category, channel) => (category && prefs[category] ? prefs[category][channel] !== false : true);

const view = async (userId) => {
  const user = await User.findByPk(userId, { attributes: ["id", "email", "phone", "language"], include: ["role"] });
  const prefs = await userChannels(userId);
  const scope = user.role?.scope;
  const platformOn = enabledChannels();
  // Raasta kaam ka hai? platform par chalu + provider + user ka email / mobile
  const channels = CHANNELS.map((ch) => {
    const contact = ch === "EMAIL" ? user.email : ch === "IN_APP" ? true : user.phone;
    const provider = ch === "IN_APP" || Boolean(getChannelProvider(ch));
    return { channel: ch, available: platformOn.includes(ch) && provider, hasContact: Boolean(contact) };
  });
  return {
    language: user.language || "en",
    contact: { email: user.email || null, phone: user.phone || null },
    channels,
    categories: CATEGORY_KEYS.filter((c) => !scope || CATEGORIES[c].scopes.includes(scope)).map((key) => ({
      key,
      mandatory: Boolean(CATEGORIES[key].mandatory),
      channels: prefs[key],
    })),
  };
};

export const getPreferences = (actor) => view(actor.id);

/** { language?, categories?: { orders: { SMS: false } } } -> sirf di gayi keys badalti hain */
export const updatePreferences = async (actor, { language, categories }) => {
  await sequelize.transaction(async (transaction) => {
    if (language) await User.update({ language }, { where: { id: actor.id }, transaction });
    if (categories) {
      const [row] = await NotificationPreference.findOrCreate({ where: { userId: actor.id }, defaults: { channels: {} }, transaction, lock: transaction.LOCK.UPDATE });
      const next = { ...row.channels };
      for (const [cat, chans] of Object.entries(categories)) {
        if (CATEGORIES[cat].mandatory) continue; // validator pehle hi rokta hai
        next[cat] = { ...(next[cat] || {}), ...chans };
      }
      await row.update({ channels: next }, { transaction });
    }
  });
  return view(actor.id);
};

