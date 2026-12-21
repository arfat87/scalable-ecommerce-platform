import pg from "pg";

export const pool = new pg.Pool({
  host: process.env.POSTGRES_HOST || "postgres",
  port: Number(process.env.POSTGRES_PORT || 5432),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: "payment_db",
});

export async function initPaymentDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      amount NUMERIC(10, 2) NOT NULL,
      status VARCHAR(20) NOT NULL,
      idempotency_key VARCHAR(150) UNIQUE NOT NULL,
      provider_ref VARCHAR(100),
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
}
