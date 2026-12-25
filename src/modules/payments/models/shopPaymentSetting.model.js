import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";

// Har shop ke bhugtan ke tareeke (sirf SUPER_ADMIN badalta hai). Row na ho = pehle jaisa (sab chalu, gateway .env wala).
//   checkoutCod / checkoutOnline: grahak checkout par kya chun sakta hai
//   counterMethods: dukaan par darj hone wale (CASH, UPI, CARD, BANK_TRANSFER, UDHAAR)
//   upiId / upiName: grahak ko dikhne wala shop ka UPI
//   gatewayProvider: inherit (.env) | razorpay (shop ka apna) | off ; gatewayKeyId public, secret encrypted (secretsCipher)
const ShopPaymentSetting = sequelize.define(
  "ShopPaymentSetting",
  {
    shopId: { type: DataTypes.INTEGER, primaryKey: true },
    checkoutCod: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    codAdvancePercent: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 }, // COD (ghar delivery): kam se kam itna % pehle online; 0 = kuch nahi
    checkoutOnline: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    counterMethods: { type: DataTypes.JSONB, allowNull: false, defaultValue: ["CASH", "UPI", "CARD", "BANK_TRANSFER", "UDHAAR"] },
    upiId: { type: DataTypes.STRING(100) },
    upiName: { type: DataTypes.STRING(100) },
    gatewayProvider: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "inherit" },
    gatewayKeyId: { type: DataTypes.STRING(100) },
    secretsCipher: { type: DataTypes.TEXT },
    updatedBy: { type: DataTypes.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL" },
  },
  {
    tableName: "shop_payment_settings",
    underscored: true,
    hooks: {
      // shopId hi primary key: FK alag se (sync PK par FK nahi lagata)
      afterSync: async () => {
        await sequelize.query(`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shop_payment_settings_shop_fk') THEN
            ALTER TABLE shop_payment_settings ADD CONSTRAINT shop_payment_settings_shop_fk FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE;
          END IF; END $$;`);
      },
    },
  }
);
ShopPaymentSetting.belongsTo(Shop, { foreignKey: "shopId", as: "shop", constraints: false });

export default ShopPaymentSetting;
