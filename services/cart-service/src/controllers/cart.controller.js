import { AppError } from "../../../../shared/errors/index.js";

export const GUEST_CART_TTL_SECONDS = 604800; // 7 days

export function resolveCartOwner(req) {
  const rawUserId = req.headers?.["x-user-id"];
  if (rawUserId !== undefined && rawUserId !== null && String(rawUserId).trim() !== "") {
    const userId = String(rawUserId).trim();
    return {
      key: `cart:user:${userId}`,
      ttl: null,
      ownerType: "user",
      ownerId: userId,
    };
  }

  const rawGuestId = req.headers?.["x-guest-id"];
  if (rawGuestId !== undefined && rawGuestId !== null && String(rawGuestId).trim() !== "") {
    const guestId = String(rawGuestId).trim();
    return {
      key: `cart:guest:${guestId}`,
      ttl: GUEST_CART_TTL_SECONDS,
      ownerType: "guest",
      ownerId: guestId,
    };
  }

  throw new AppError(401, "UNAUTHORIZED", "Missing user or guest identity");
}

export function formatCart(itemsObj) {
  if (!itemsObj || typeof itemsObj !== "object") {
    return { items: [], itemCount: 0, subtotal: 0 };
  }

  const items = [];
  let itemCount = 0;
  let rawSubtotal = 0;

  for (const rawValue of Object.values(itemsObj)) {
    let parsed;
    try {
      parsed = typeof rawValue === "string" ? JSON.parse(rawValue) : rawValue;
    } catch {
      continue;
    }

    if (!parsed || typeof parsed !== "object") continue;

    const quantity = Number(parsed.quantity) || 0;
    const unitPrice = Number(parsed.unitPrice) || 0;
    if (quantity <= 0) continue;

    items.push({
      productId: String(parsed.productId),
      name: String(parsed.name || ""),
      unitPrice,
      quantity,
      imageUrl: parsed.imageUrl ?? null,
    });

    itemCount += quantity;
    rawSubtotal += unitPrice * quantity;
  }

  return {
    items,
    itemCount,
    subtotal: Number(rawSubtotal.toFixed(2)),
  };
}

export function createCartController(redis) {
  async function getCart(req, res, next) {
    try {
      const { key } = resolveCartOwner(req);
      const raw = await redis.hgetall(key);
      return res.status(200).json(formatCart(raw));
    } catch (err) {
      return next(err);
    }
  }

  async function addItem(req, res, next) {
    try {
      const { key, ttl } = resolveCartOwner(req);
      const { productId, name, unitPrice, quantity, imageUrl = null } = req.body || {};

      if (productId === undefined || productId === null || String(productId).trim() === "") {
        throw new AppError(400, "VALIDATION_ERROR", "productId is required");
      }
      if (typeof name !== "string" || name.trim() === "") {
        throw new AppError(400, "VALIDATION_ERROR", "name is required");
      }

      const parsedPrice = Number(unitPrice);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        throw new AppError(400, "VALIDATION_ERROR", "unitPrice must be a non-negative number");
      }

      const parsedQty = Number(quantity);
      if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
        throw new AppError(400, "VALIDATION_ERROR", "quantity must be a positive integer");
      }

      const pid = String(productId).trim();
      const existingRaw = await redis.hget(key, pid);
      let statusCode = 201;
      let nextItem;

      if (existingRaw) {
        const existing = JSON.parse(existingRaw);
        statusCode = 200;
        nextItem = {
          productId: pid,
          name: name.trim(),
          unitPrice: Number(parsedPrice.toFixed(2)),
          quantity: Number(existing.quantity || 0) + parsedQty,
          imageUrl: imageUrl !== undefined && imageUrl !== null ? imageUrl : (existing.imageUrl ?? null),
        };
      } else {
        nextItem = {
          productId: pid,
          name: name.trim(),
          unitPrice: Number(parsedPrice.toFixed(2)),
          quantity: parsedQty,
          imageUrl: imageUrl ?? null,
        };
      }

      await redis.hset(key, pid, JSON.stringify(nextItem));
      if (ttl) {
        await redis.expire(key, ttl);
      }

      const raw = await redis.hgetall(key);
      return res.status(statusCode).json(formatCart(raw));
    } catch (err) {
      return next(err);
    }
  }

  async function updateItem(req, res, next) {
    try {
      const { key, ttl } = resolveCartOwner(req);
      const pid = String(req.params.productId || "").trim();
      if (!pid) {
        throw new AppError(400, "VALIDATION_ERROR", "productId is required");
      }

      const rawQty = req.body?.quantity;
      if (rawQty === undefined || rawQty === null || !Number.isInteger(Number(rawQty))) {
        throw new AppError(400, "VALIDATION_ERROR", "quantity must be an integer");
      }

      const parsedQty = Number(rawQty);

      if (parsedQty <= 0) {
        await redis.hdel(key, pid);
      } else {
        const existingRaw = await redis.hget(key, pid);
        if (!existingRaw) {
          throw new AppError(404, "CART_ITEM_NOT_FOUND", "Item not found in cart");
        }

        const existing = JSON.parse(existingRaw);
        const updatedItem = {
          ...existing,
          quantity: parsedQty,
        };

        await redis.hset(key, pid, JSON.stringify(updatedItem));
        if (ttl) {
          await redis.expire(key, ttl);
        }
      }

      const raw = await redis.hgetall(key);
      return res.status(200).json(formatCart(raw));
    } catch (err) {
      return next(err);
    }
  }

  async function removeItem(req, res, next) {
    try {
      const { key } = resolveCartOwner(req);
      const pid = String(req.params.productId || "").trim();
      if (!pid) {
        throw new AppError(400, "VALIDATION_ERROR", "productId is required");
      }

      await redis.hdel(key, pid);
      const raw = await redis.hgetall(key);
      return res.status(200).json(formatCart(raw));
    } catch (err) {
      return next(err);
    }
  }

  async function clearCart(req, res, next) {
    try {
      const { key } = resolveCartOwner(req);
      await redis.del(key);
      return res.status(200).json({ items: [], itemCount: 0, subtotal: 0 });
    } catch (err) {
      return next(err);
    }
  }

  return {
    getCart,
    addItem,
    updateItem,
    removeItem,
    clearCart,
  };
}
