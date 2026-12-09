import sequelize from "../../config/db.js";

// Service = business logic + database ka kaam
export const checkDatabase = async () => {
  try {
    await sequelize.authenticate();
    return { db: "connected" };
  } catch (error) {
    return { db: "disconnected", error: error.message };
  }
};
