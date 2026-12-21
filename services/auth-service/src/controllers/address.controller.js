import { pool } from "../db.js";
import { AppError } from "../../../../shared/errors/index.js";

const ADDRESS_COLUMNS =
  "id, user_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at";

function requireUserId(req) {
  const raw = req.headers["x-user-id"];
  const userId = Number(raw);
  if (!raw || !Number.isInteger(userId) || userId <= 0) {
    throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
  }
  return userId;
}

function parseAddressId(rawId) {
  const addressId = Number(rawId);
  if (!rawId || !Number.isInteger(addressId) || addressId <= 0) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid address id");
  }
  return addressId;
}

export async function listAddresses(req, res, next) {
  try {
    const userId = requireUserId(req);
    const { rows } = await pool.query(
      `SELECT ${ADDRESS_COLUMNS}
       FROM addresses
       WHERE user_id = $1
       ORDER BY is_default DESC, created_at DESC, id DESC`,
      [userId]
    );
    res.status(200).json({ addresses: rows });
  } catch (err) {
    next(err);
  }
}

export async function createAddress(req, res, next) {
  let client;
  try {
    const userId = requireUserId(req);
    const body = req.body || {};

    const label = body.label !== undefined && body.label !== null ? String(body.label).trim() : null;
    const line1 = typeof body.line1 === "string" ? body.line1.trim() : "";
    const line2 = body.line2 !== undefined && body.line2 !== null ? String(body.line2).trim() : null;
    const city = typeof body.city === "string" ? body.city.trim() : "";
    const state = typeof body.state === "string" ? body.state.trim() : "";
    const rawPostal = body.postal_code ?? body.postalCode;
    const postalCode = typeof rawPostal === "string" ? rawPostal.trim() : "";
    const country =
      typeof body.country === "string" && body.country.trim().length > 0
        ? body.country.trim()
        : "India";
    const isDefault = Boolean(body.is_default ?? body.isDefault ?? false);

    if (!line1 || !city || !state || !postalCode) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "line1, city, state, and postal_code are required"
      );
    }

    client = await pool.connect();
    await client.query("BEGIN");

    if (isDefault) {
      await client.query(
        `UPDATE addresses
         SET is_default = FALSE, updated_at = NOW()
         WHERE user_id = $1 AND is_default = TRUE`,
        [userId]
      );
    }

    const { rows } = await client.query(
      `INSERT INTO addresses
         (user_id, label, line1, line2, city, state, postal_code, country, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING ${ADDRESS_COLUMNS}`,
      [userId, label || null, line1, line2 || null, city, state, postalCode, country, isDefault]
    );

    await client.query("COMMIT");
    res.status(201).json({ address: rows[0] });
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }
    next(err);
  } finally {
    if (client) {
      client.release();
    }
  }
}

export async function updateAddress(req, res, next) {
  let client;
  try {
    const userId = requireUserId(req);
    const addressId = parseAddressId(req.params.id);
    const body = req.body || {};

    const updates = [];
    const values = [];
    let idx = 1;

    if (body.label !== undefined) {
      updates.push(`label = $${idx++}`);
      values.push(body.label === null ? null : String(body.label).trim() || null);
    }
    if (body.line1 !== undefined) {
      const val = typeof body.line1 === "string" ? body.line1.trim() : "";
      if (!val) throw new AppError(400, "VALIDATION_ERROR", "line1 cannot be empty");
      updates.push(`line1 = $${idx++}`);
      values.push(val);
    }
    if (body.line2 !== undefined) {
      updates.push(`line2 = $${idx++}`);
      values.push(body.line2 === null ? null : String(body.line2).trim() || null);
    }
    if (body.city !== undefined) {
      const val = typeof body.city === "string" ? body.city.trim() : "";
      if (!val) throw new AppError(400, "VALIDATION_ERROR", "city cannot be empty");
      updates.push(`city = $${idx++}`);
      values.push(val);
    }
    if (body.state !== undefined) {
      const val = typeof body.state === "string" ? body.state.trim() : "";
      if (!val) throw new AppError(400, "VALIDATION_ERROR", "state cannot be empty");
      updates.push(`state = $${idx++}`);
      values.push(val);
    }
    const rawPostal = body.postal_code !== undefined ? body.postal_code : body.postalCode;
    if (rawPostal !== undefined) {
      const val = typeof rawPostal === "string" ? rawPostal.trim() : "";
      if (!val) throw new AppError(400, "VALIDATION_ERROR", "postal_code cannot be empty");
      updates.push(`postal_code = $${idx++}`);
      values.push(val);
    }
    if (body.country !== undefined) {
      const val = typeof body.country === "string" ? body.country.trim() : "";
      if (!val) throw new AppError(400, "VALIDATION_ERROR", "country cannot be empty");
      updates.push(`country = $${idx++}`);
      values.push(val);
    }

    const hasIsDefault = body.is_default !== undefined || body.isDefault !== undefined;
    const isDefault = hasIsDefault ? Boolean(body.is_default ?? body.isDefault) : undefined;
    if (hasIsDefault) {
      updates.push(`is_default = $${idx++}`);
      values.push(isDefault);
    }

    if (updates.length === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "No fields provided to update");
    }

    client = await pool.connect();
    await client.query("BEGIN");

    const existing = await client.query(
      "SELECT id FROM addresses WHERE id = $1 AND user_id = $2",
      [addressId, userId]
    );
    if (existing.rows.length === 0) {
      throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
    }

    if (isDefault === true) {
      await client.query(
        `UPDATE addresses
         SET is_default = FALSE, updated_at = NOW()
         WHERE user_id = $1 AND id <> $2 AND is_default = TRUE`,
        [userId, addressId]
      );
    }

    updates.push("updated_at = NOW()");
    values.push(addressId, userId);

    const { rows } = await client.query(
      `UPDATE addresses
       SET ${updates.join(", ")}
       WHERE id = $${idx++} AND user_id = $${idx}
       RETURNING ${ADDRESS_COLUMNS}`,
      values
    );

    await client.query("COMMIT");
    res.status(200).json({ address: rows[0] });
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }
    next(err);
  } finally {
    if (client) {
      client.release();
    }
  }
}

export async function deleteAddress(req, res, next) {
  try {
    const userId = requireUserId(req);
    const addressId = parseAddressId(req.params.id);

    const { rows } = await pool.query(
      "DELETE FROM addresses WHERE id = $1 AND user_id = $2 RETURNING id",
      [addressId, userId]
    );

    if (rows.length === 0) {
      throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
    }

    res.status(200).json({ message: "Address deleted successfully", id: rows[0].id });
  } catch (err) {
    next(err);
  }
}
