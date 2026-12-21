import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { pool } from "../db.js";
import { AppError } from "../../../../shared/errors/index.js";

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "dev_access_secret";
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "dev_refresh_secret";

function generateTokens(user) {
  const payload = { userId: user.id, email: user.email, role: user.role };
  const accessToken = jwt.sign(payload, ACCESS_SECRET, { expiresIn: "15m" });
  const refreshToken = jwt.sign({ userId: user.id }, REFRESH_SECRET, { expiresIn: "7d" });
  return { accessToken, refreshToken };
}

export async function register(req, res, next) {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password || password.length < 6) {
      throw new AppError(400, "VALIDATION_ERROR", "Name, email, and password (min 6 chars) are required");
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await pool.query("SELECT id FROM users WHERE email = $1", [normalizedEmail]);
    if (existing.rows.length > 0) {
      throw new AppError(409, "EMAIL_EXISTS", "Email is already registered");
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'CUSTOMER')
       RETURNING id, name, email, role, created_at`,
      [name.trim(), normalizedEmail, passwordHash]
    );

    const user = rows[0];
    const { accessToken, refreshToken } = generateTokens(user);

    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
      [user.id, refreshToken]
    );

    res.status(201).json({ user, accessToken, refreshToken });
  } catch (err) {
    next(err);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      throw new AppError(400, "VALIDATION_ERROR", "Email and password are required");
    }

    const { rows } = await pool.query(
      "SELECT id, name, email, password_hash, role FROM users WHERE email = $1",
      [email.trim().toLowerCase()]
    );

    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const { accessToken, refreshToken } = generateTokens(user);

    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
      [user.id, refreshToken]
    );

    res.status(200).json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      accessToken,
      refreshToken,
    });
  } catch (err) {
    next(err);
  }
}

export async function refresh(req, res, next) {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      throw new AppError(400, "MISSING_TOKEN", "Refresh token is required");
    }

    const decoded = jwt.verify(refreshToken, REFRESH_SECRET);
    const tokenCheck = await pool.query(
      "SELECT id FROM refresh_tokens WHERE token = $1 AND user_id = $2 AND expires_at > NOW()",
      [refreshToken, decoded.userId]
    );

    if (tokenCheck.rows.length === 0) {
      throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token expired or revoked");
    }

    const userRes = await pool.query("SELECT id, email, role FROM users WHERE id = $1", [decoded.userId]);
    if (userRes.rows.length === 0) {
      throw new AppError(404, "USER_NOT_FOUND", "User no longer exists");
    }

    const user = userRes.rows[0];
    const accessToken = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      ACCESS_SECRET,
      { expiresIn: "15m" }
    );

    res.status(200).json({ accessToken });
  } catch (err) {
    if (err.name === "JsonWebTokenError" || err.name === "TokenExpiredError") {
      return next(new AppError(401, "INVALID_REFRESH_TOKEN", "Invalid or expired refresh token"));
    }
    next(err);
  }
}

export async function logout(req, res, next) {
  try {
    const { refreshToken } = req.body;
    if (refreshToken) {
      await pool.query("DELETE FROM refresh_tokens WHERE token = $1", [refreshToken]);
    }
    res.status(200).json({ message: "Logged out successfully" });
  } catch (err) {
    next(err);
  }
}

export async function getMe(req, res, next) {
  try {
    // Gateway JWT verify karke X-User-Id header bhejta hai
    const userId = req.headers["x-user-id"];
    if (!userId || !Number.isInteger(Number(userId)) || Number(userId) <= 0) {
      throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
    }

    const { rows } = await pool.query(
      "SELECT id, name, email, phone, role, created_at, updated_at FROM users WHERE id = $1",
      [Number(userId)]
    );

    if (rows.length === 0) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found");
    }

    res.status(200).json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
}

export async function updateMe(req, res, next) {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId || !Number.isInteger(Number(userId)) || Number(userId) <= 0) {
      throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
    }

    const { name, phone } = req.body || {};
    if (name === undefined && phone === undefined) {
      throw new AppError(400, "VALIDATION_ERROR", "At least one of name or phone must be provided");
    }

    let normalizedName = null;
    if (name !== undefined) {
      if (typeof name !== "string" || name.trim().length === 0 || name.trim().length > 100) {
        throw new AppError(400, "VALIDATION_ERROR", "Name must be a non-empty string (max 100 chars)");
      }
      normalizedName = name.trim();
    }

    const updatePhone = phone !== undefined;
    let normalizedPhone = null;
    if (updatePhone && phone !== null) {
      if (typeof phone !== "string" || phone.trim().length > 30) {
        throw new AppError(400, "VALIDATION_ERROR", "Phone must be a string up to 30 characters");
      }
      normalizedPhone = phone.trim() || null;
    }

    const { rows } = await pool.query(
      `UPDATE users
       SET name = COALESCE($1, name),
           phone = CASE WHEN $2::boolean THEN $3 ELSE phone END,
           updated_at = NOW()
       WHERE id = $4
       RETURNING id, name, email, phone, role, created_at, updated_at`,
      [normalizedName, updatePhone, normalizedPhone, Number(userId)]
    );

    if (rows.length === 0) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found");
    }

    res.status(200).json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
}

export async function seedAdminUser(logger) {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) {
    return false;
  }

  const normalizedEmail = adminEmail.trim().toLowerCase();
  const adminName = (process.env.ADMIN_NAME || "Platform Admin").trim();

  const existing = await pool.query("SELECT id FROM users WHERE email = $1", [normalizedEmail]);
  if (existing.rows.length > 0) {
    logger?.info("Admin user already exists", { email: normalizedEmail });
    return false;
  }

  const passwordHash = await bcrypt.hash(adminPassword, 10);
  const { rows } = await pool.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'ADMIN')
     ON CONFLICT (email) DO NOTHING
     RETURNING id, email, role`,
    [adminName, normalizedEmail, passwordHash]
  );

  if (rows.length > 0) {
    logger?.info("Seeded initial ADMIN user", { userId: rows[0].id, email: rows[0].email });
    return true;
  }
  return false;
}
