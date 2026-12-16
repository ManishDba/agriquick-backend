import { Sequelize } from "sequelize";
import "dotenv/config";

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    dialect: process.env.DB_DIALECT,
    logging: false,
    // Supabase / managed Postgres: DB_SSL=true (connection encrypted rehta hai)
    ...(process.env.DB_SSL === "true" && {
      dialectOptions: { ssl: { require: true, rejectUnauthorized: false } },
    }),
  }
);

export const connectDatabase = async () => {
  try {
    await sequelize.authenticate();
    console.log("AgriQuick Database connected successfully!");
  } catch (error) {
    console.error("Database connection failed:", error.message);
    process.exit(1);
  }
};

export default sequelize;
