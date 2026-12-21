import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { pool, initAuthDb } from "../src/db.js";
import {
  register,
  login,
  getMe,
  updateMe,
  seedAdminUser,
} from "../src/controllers/auth.controller.js";
import {
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
} from "../src/controllers/address.controller.js";

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe("auth-service", () => {
  let originalQuery;
  let originalConnect;
  const savedEnv = {
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_NAME: process.env.ADMIN_NAME,
  };

  beforeEach(() => {
    originalQuery = pool.query;
    originalConnect = pool.connect;
  });

  afterEach(() => {
    pool.query = originalQuery;
    pool.connect = originalConnect;
    if (savedEnv.ADMIN_EMAIL === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = savedEnv.ADMIN_EMAIL;
    if (savedEnv.ADMIN_PASSWORD === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = savedEnv.ADMIN_PASSWORD;
    if (savedEnv.ADMIN_NAME === undefined) delete process.env.ADMIN_NAME;
    else process.env.ADMIN_NAME = savedEnv.ADMIN_NAME;
  });

  describe("initAuthDb", () => {
    it("creates users, refresh_tokens, addresses tables and safe user columns", async () => {
      const sqls = [];
      pool.query = async (sql) => {
        sqls.push(sql);
        return { rows: [] };
      };

      await initAuthDb();

      const combined = sqls.join("\n");
      assert.match(combined, /CREATE TABLE IF NOT EXISTS users/i);
      assert.match(combined, /ALTER TABLE users[\s\S]*ADD COLUMN IF NOT EXISTS phone VARCHAR\(30\)/i);
      assert.match(combined, /ALTER TABLE users[\s\S]*ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW\(\)/i);
      assert.match(combined, /CREATE TABLE IF NOT EXISTS refresh_tokens/i);
      assert.match(combined, /CREATE TABLE IF NOT EXISTS addresses/i);
      assert.match(combined, /REFERENCES users\(id\) ON DELETE CASCADE/i);
    });
  });

  describe("auth.controller", () => {
    it("register validates required fields", async () => {
      const req = { body: { name: "Alice", email: "a@b.com", password: "123" } };
      const res = createMockRes();
      let capturedErr = null;

      await register(req, res, (err) => {
        capturedErr = err;
      });

      assert.ok(capturedErr);
      assert.equal(capturedErr.statusCode, 400);
      assert.equal(capturedErr.errorCode, "VALIDATION_ERROR");
    });

    it("register creates customer and returns tokens", async () => {
      let call = 0;
      pool.query = async () => {
        call += 1;
        if (call === 1) return { rows: [] };
        if (call === 2) {
          return {
            rows: [
              {
                id: 7,
                name: "Alice",
                email: "alice@example.com",
                role: "CUSTOMER",
                created_at: "2026-01-01T00:00:00Z",
              },
            ],
          };
        }
        return { rows: [] };
      };

      const req = {
        body: { name: "Alice", email: "Alice@Example.com", password: "password123" },
      };
      const res = createMockRes();
      let capturedErr = null;

      await register(req, res, (err) => {
        capturedErr = err;
      });

      assert.equal(capturedErr, null);
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.user.email, "alice@example.com");
      assert.ok(res.body.accessToken);
      assert.ok(res.body.refreshToken);
    });

    it("login authenticates valid user and rejects invalid password", async () => {
      const hash = await bcrypt.hash("secret123", 4);
      pool.query = async (sql) => {
        if (sql.includes("SELECT id, name, email")) {
          return {
            rows: [
              {
                id: 9,
                name: "Bob",
                email: "bob@example.com",
                password_hash: hash,
                role: "CUSTOMER",
              },
            ],
          };
        }
        return { rows: [] };
      };

      const badRes = createMockRes();
      let badErr = null;
      await login(
        { body: { email: "bob@example.com", password: "wrong" } },
        badRes,
        (err) => {
          badErr = err;
        }
      );
      assert.equal(badErr.statusCode, 401);

      const okRes = createMockRes();
      let okErr = null;
      await login(
        { body: { email: "bob@example.com", password: "secret123" } },
        okRes,
        (err) => {
          okErr = err;
        }
      );
      assert.equal(okErr, null);
      assert.equal(okRes.statusCode, 200);
      assert.equal(okRes.body.user.id, 9);
      assert.ok(okRes.body.accessToken);
    });

    it("getMe requires x-user-id and returns user profile", async () => {
      let err401 = null;
      await getMe({ headers: {} }, createMockRes(), (e) => {
        err401 = e;
      });
      assert.equal(err401.statusCode, 401);

      pool.query = async () => ({
        rows: [
          {
            id: 5,
            name: "Neha",
            email: "neha@example.com",
            phone: "+91-9876543210",
            role: "CUSTOMER",
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-02T00:00:00Z",
          },
        ],
      });

      const res = createMockRes();
      let capturedErr = null;
      await getMe({ headers: { "x-user-id": "5" } }, res, (e) => {
        capturedErr = e;
      });

      assert.equal(capturedErr, null);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.user.phone, "+91-9876543210");
    });

    it("updateMe updates name and phone for authenticated user", async () => {
      let capturedParams = null;
      pool.query = async (_sql, params) => {
        capturedParams = params;
        return {
          rows: [
            {
              id: 5,
              name: "Neha Sharma",
              email: "neha@example.com",
              phone: "+91-9999999999",
              role: "CUSTOMER",
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-03T00:00:00Z",
            },
          ],
        };
      };

      const res = createMockRes();
      let capturedErr = null;
      await updateMe(
        {
          headers: { "x-user-id": "5" },
          body: { name: "  Neha Sharma  ", phone: "+91-9999999999" },
        },
        res,
        (e) => {
          capturedErr = e;
        }
      );

      assert.equal(capturedErr, null);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.user.name, "Neha Sharma");
      assert.equal(res.body.user.phone, "+91-9999999999");
      assert.deepEqual(capturedParams, ["Neha Sharma", true, "+91-9999999999", 5]);
    });

    it("updateMe rejects empty payload and missing auth header", async () => {
      let err401 = null;
      await updateMe({ headers: {}, body: { name: "Test" } }, createMockRes(), (e) => {
        err401 = e;
      });
      assert.equal(err401.statusCode, 401);

      let err400 = null;
      await updateMe({ headers: { "x-user-id": "5" }, body: {} }, createMockRes(), (e) => {
        err400 = e;
      });
      assert.equal(err400.statusCode, 400);
    });

    it("seedAdminUser skips when env vars are unset", async () => {
      delete process.env.ADMIN_EMAIL;
      delete process.env.ADMIN_PASSWORD;
      let queried = false;
      pool.query = async () => {
        queried = true;
        return { rows: [] };
      };

      const seeded = await seedAdminUser({ info: () => {} });
      assert.equal(seeded, false);
      assert.equal(queried, false);
    });

    it("seedAdminUser inserts ADMIN when not yet in DB and skips when existing", async () => {
      process.env.ADMIN_EMAIL = "Admin@Shop.com";
      process.env.ADMIN_PASSWORD = "AdminPassword123!";
      process.env.ADMIN_NAME = "Super Admin";

      const queries = [];
      pool.query = async (sql, params) => {
        queries.push({ sql, params });
        if (sql.startsWith("SELECT")) return { rows: [] };
        return { rows: [{ id: 1, email: "admin@shop.com", role: "ADMIN" }] };
      };

      const seeded = await seedAdminUser({ info: () => {} });
      assert.equal(seeded, true);
      assert.equal(queries.length, 2);
      assert.equal(queries[1].params[1], "admin@shop.com");
      assert.ok(await bcrypt.compare("AdminPassword123!", queries[1].params[2]));

      pool.query = async () => ({ rows: [{ id: 1 }] });
      const seededAgain = await seedAdminUser({ info: () => {} });
      assert.equal(seededAgain, false);
    });
  });

  describe("address.controller", () => {
    it("listAddresses returns addresses scoped to x-user-id", async () => {
      let passedParams = null;
      pool.query = async (_sql, params) => {
        passedParams = params;
        return {
          rows: [{ id: 1, user_id: 12, line1: "123 MG Road", city: "Bengaluru", is_default: true }],
        };
      };

      const res = createMockRes();
      let err = null;
      await listAddresses({ headers: { "x-user-id": "12" } }, res, (e) => {
        err = e;
      });

      assert.equal(err, null);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(passedParams, [12]);
      assert.equal(res.body.addresses.length, 1);
    });

    it("createAddress toggles is_default inside a DB transaction", async () => {
      const txQueries = [];
      let released = false;
      pool.connect = async () => ({
        async query(sql, params) {
          txQueries.push({ sql: sql.trim(), params });
          if (sql.includes("INSERT INTO addresses")) {
            return {
              rows: [
                {
                  id: 10,
                  user_id: 12,
                  label: "Home",
                  line1: "42 Park St",
                  line2: null,
                  city: "Kolkata",
                  state: "WB",
                  postal_code: "700016",
                  country: "India",
                  is_default: true,
                },
              ],
            };
          }
          return { rows: [] };
        },
        release() {
          released = true;
        },
      });

      const res = createMockRes();
      let err = null;
      await createAddress(
        {
          headers: { "x-user-id": "12" },
          body: {
            label: "Home",
            line1: "42 Park St",
            city: "Kolkata",
            state: "WB",
            postal_code: "700016",
            is_default: true,
          },
        },
        res,
        (e) => {
          err = e;
        }
      );

      assert.equal(err, null);
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.address.id, 10);
      assert.equal(released, true);
      assert.equal(txQueries[0].sql, "BEGIN");
      assert.match(txQueries[1].sql, /UPDATE addresses[\s\S]*SET is_default = FALSE/i);
      assert.match(txQueries[2].sql, /INSERT INTO addresses/i);
      assert.equal(txQueries[3].sql, "COMMIT");
    });

    it("createAddress validates required fields", async () => {
      let err = null;
      await createAddress(
        { headers: { "x-user-id": "12" }, body: { line1: "Only line1" } },
        createMockRes(),
        (e) => {
          err = e;
        }
      );
      assert.equal(err.statusCode, 400);
      assert.equal(err.errorCode, "VALIDATION_ERROR");
    });

    it("updateAddress unsets other defaults in transaction and returns 404 if not owned", async () => {
      const txQueries = [];
      pool.connect = async () => ({
        async query(sql, params) {
          txQueries.push({ sql: sql.trim(), params });
          if (sql.startsWith("SELECT id FROM addresses")) {
            return { rows: [{ id: 10 }] };
          }
          if (sql.startsWith("UPDATE addresses") && sql.includes("RETURNING")) {
            return {
              rows: [{ id: 10, user_id: 12, city: "Mumbai", is_default: true }],
            };
          }
          return { rows: [] };
        },
        release() {},
      });

      const res = createMockRes();
      let err = null;
      await updateAddress(
        {
          headers: { "x-user-id": "12" },
          params: { id: "10" },
          body: { city: "Mumbai", is_default: true },
        },
        res,
        (e) => {
          err = e;
        }
      );

      assert.equal(err, null);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.address.city, "Mumbai");
      assert.equal(txQueries[0].sql, "BEGIN");
      assert.match(txQueries[2].sql, /SET is_default = FALSE/i);
      assert.equal(txQueries[txQueries.length - 1].sql, "COMMIT");

      // Test 404 when address not owned
      let rolledBack = false;
      pool.connect = async () => ({
        async query(sql) {
          if (sql === "ROLLBACK") rolledBack = true;
          if (sql.startsWith("SELECT id FROM addresses")) return { rows: [] };
          return { rows: [] };
        },
        release() {},
      });

      let notFoundErr = null;
      await updateAddress(
        {
          headers: { "x-user-id": "12" },
          params: { id: "999" },
          body: { city: "Delhi" },
        },
        createMockRes(),
        (e) => {
          notFoundErr = e;
        }
      );
      assert.equal(notFoundErr.statusCode, 404);
      assert.equal(rolledBack, true);
    });

    it("deleteAddress deletes owned address and returns 404 otherwise", async () => {
      pool.query = async () => ({ rows: [{ id: 10 }] });
      const res = createMockRes();
      let err = null;
      await deleteAddress(
        { headers: { "x-user-id": "12" }, params: { id: "10" } },
        res,
        (e) => {
          err = e;
        }
      );
      assert.equal(err, null);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.id, 10);

      pool.query = async () => ({ rows: [] });
      let err404 = null;
      await deleteAddress(
        { headers: { "x-user-id": "12" }, params: { id: "999" } },
        createMockRes(),
        (e) => {
          err404 = e;
        }
      );
      assert.equal(err404.statusCode, 404);
    });
  });
});
