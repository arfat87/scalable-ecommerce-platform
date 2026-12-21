import { describe, it } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Product, { productSchema } from "../src/models/product.model.js";
import {
  getOrLoadProduct,
  invalidateProduct,
  PRODUCT_CACHE_TTL,
  productCacheKey,
} from "../src/cache/product.cache.js";
import { createProductController, requireAdmin } from "../src/controllers/product.controller.js";
import {
  createInventoryHandlers,
  loadInventoryProto,
  releaseStockItems,
} from "../src/grpc/inventory.server.js";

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

describe("Product Model Schema", () => {
  it("validates a complete valid product", () => {
    const doc = new Product({
      name: "Wireless Headphones",
      description: "Noise cancelling over-ear headphones",
      sku: "WH-1000XM5",
      category: "electronics",
      price: 299.99,
      stock: 50,
      reservedStock: 5,
      imageUrl: "https://example.com/headphones.jpg",
    });

    const err = doc.validateSync();
    assert.equal(err, undefined);
    assert.equal(doc.isActive, true);
  });

  it("rejects negative price and negative stock", () => {
    const doc = new Product({
      name: "Bad Product",
      sku: "BAD-01",
      category: "misc",
      price: -10,
      stock: -1,
    });

    const err = doc.validateSync();
    assert.ok(err);
    assert.ok(err.errors.price);
    assert.ok(err.errors.stock);
  });

  it("defines a text index on name and description", () => {
    const indexes = productSchema.indexes();
    const hasTextIndex = indexes.some(
      ([fields]) => fields.name === "text" && fields.description === "text"
    );
    assert.equal(hasTextIndex, true);
  });
});

describe("Product Redis Cache (fail-open)", () => {
  it("returns cached product on hit without invoking loader", async () => {
    const id = new mongoose.Types.ObjectId().toString();
    const cachedDoc = { _id: id, name: "Cached Phone", price: 500 };
    let loaderCalled = false;

    const fakeRedis = {
      async get(key) {
        assert.equal(key, productCacheKey(id));
        return JSON.stringify(cachedDoc);
      },
      async set() {
        throw new Error("should not be called on cache hit");
      },
    };

    const result = await getOrLoadProduct(
      id,
      async () => {
        loaderCalled = true;
        return null;
      },
      fakeRedis
    );

    assert.equal(result.cacheHit, true);
    assert.deepEqual(result.product, cachedDoc);
    assert.equal(loaderCalled, false);
  });

  it("loads from DB on cache miss and stores with 300s TTL", async () => {
    const id = new mongoose.Types.ObjectId().toString();
    const dbDoc = { _id: id, name: "Laptop", price: 1200 };
    const setCalls = [];

    const fakeRedis = {
      async get() {
        return null;
      },
      async set(key, value, mode, ttl) {
        setCalls.push({ key, value, mode, ttl });
      },
    };

    const result = await getOrLoadProduct(id, async () => dbDoc, fakeRedis);

    assert.equal(result.cacheHit, false);
    assert.deepEqual(result.product, dbDoc);
    assert.equal(setCalls.length, 1);
    assert.equal(setCalls[0].key, `product:${id}`);
    assert.equal(setCalls[0].mode, "EX");
    assert.equal(setCalls[0].ttl, PRODUCT_CACHE_TTL);
  });

  it("fails open when Redis throws on get/set/del", async () => {
    const id = new mongoose.Types.ObjectId().toString();
    const dbDoc = { _id: id, name: "Keyboard", price: 99 };

    const brokenRedis = {
      async get() {
        throw new Error("ECONNREFUSED");
      },
      async set() {
        throw new Error("ECONNREFUSED");
      },
      async del() {
        throw new Error("ECONNREFUSED");
      },
    };

    const result = await getOrLoadProduct(id, async () => dbDoc, brokenRedis);
    assert.equal(result.cacheHit, false);
    assert.deepEqual(result.product, dbDoc);

    await assert.doesNotReject(() => invalidateProduct(id, brokenRedis));
  });
});

describe("Product Controller & requireAdmin Middleware", () => {
  it("requireAdmin rejects non-ADMIN with 403 AppError", () => {
    let passedErr = null;
    requireAdmin({ headers: { "x-user-role": "CUSTOMER" } }, {}, (err) => {
      passedErr = err;
    });
    assert.ok(passedErr);
    assert.equal(passedErr.statusCode, 403);
    assert.equal(passedErr.errorCode, "FORBIDDEN");
  });

  it("requireAdmin allows ADMIN role", () => {
    let passedErr = "not-called";
    requireAdmin({ headers: { "x-user-role": "ADMIN" } }, {}, (err) => {
      passedErr = err;
    });
    assert.equal(passedErr, undefined);
  });

  it("listProducts applies filters, full-text search, sort, and pagination", async () => {
    let capturedFilter = null;
    let capturedSort = null;
    let capturedSkip = null;
    let capturedLimit = null;

    const fakeModel = {
      find(filter) {
        capturedFilter = filter;
        return {
          sort(s) {
            capturedSort = s;
            return this;
          },
          skip(n) {
            capturedSkip = n;
            return this;
          },
          limit(n) {
            capturedLimit = n;
            return this;
          },
          async lean() {
            return [{ _id: "1", name: "Gaming Mouse", price: 49 }];
          },
        };
      },
      async countDocuments(filter) {
        assert.deepEqual(filter, capturedFilter);
        return 1;
      },
    };

    const ctrl = createProductController({ ProductModel: fakeModel });
    const req = {
      query: {
        page: "2",
        limit: "10",
        category: "electronics",
        minPrice: "20",
        maxPrice: "100",
        q: "mouse",
        sort: "price_asc",
      },
    };
    const res = createMockRes();

    await ctrl.listProducts(req, res, (err) => {
      throw err;
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedFilter, {
      isActive: true,
      category: "electronics",
      price: { $gte: 20, $lte: 100 },
      $text: { $search: "mouse" },
    });
    assert.deepEqual(capturedSort, { price: 1 });
    assert.equal(capturedSkip, 10);
    assert.equal(capturedLimit, 10);
    assert.equal(res.body.pagination.total, 1);
  });

  it("updateProduct and deleteProduct invalidate Redis cache", async () => {
    const id = new mongoose.Types.ObjectId().toString();
    const invalidated = [];

    const fakeModel = {
      async findByIdAndUpdate(targetId, updates) {
        return { _id: targetId, ...updates };
      },
      async findByIdAndDelete(targetId) {
        return { _id: targetId };
      },
    };

    const ctrl = createProductController({
      ProductModel: fakeModel,
      invalidate: async (keyId) => invalidated.push(keyId),
    });

    const resUpdate = createMockRes();
    await ctrl.updateProduct({ params: { id }, body: { price: 150 } }, resUpdate, (err) => {
      throw err;
    });
    assert.equal(resUpdate.statusCode, 200);

    const resDelete = createMockRes();
    await ctrl.deleteProduct({ params: { id } }, resDelete, (err) => {
      throw err;
    });
    assert.equal(resDelete.statusCode, 200);

    assert.deepEqual(invalidated, [id, id]);
  });
});

describe("gRPC InventoryService Handlers", () => {
  it("loads contracts/proto/inventory.proto with InventoryService", () => {
    const proto = loadInventoryProto();
    assert.ok(proto.InventoryService);
    assert.ok(proto.InventoryService.service.CheckStock);
    assert.ok(proto.InventoryService.service.ReserveStock);
    assert.ok(proto.InventoryService.service.ReleaseStock);
  });

  it("CheckStock identifies available and unavailable products", async () => {
    const id1 = new mongoose.Types.ObjectId().toString();
    const id2 = new mongoose.Types.ObjectId().toString();

    const fakeModel = {
      find() {
        return {
          async lean() {
            return [
              { _id: id1, stock: 10, isActive: true },
              { _id: id2, stock: 1, isActive: true },
            ];
          },
        };
      },
    };

    const { CheckStock } = createInventoryHandlers({ ProductModel: fakeModel });

    const response = await new Promise((resolve, reject) => {
      CheckStock(
        {
          request: {
            items: [
              { product_id: id1, quantity: 5 },
              { product_id: id2, quantity: 3 },
            ],
          },
        },
        (err, res) => (err ? reject(err) : resolve(res))
      );
    });

    assert.equal(response.available, false);
    assert.deepEqual(response.unavailable_product_ids, [id2]);
  });

  it("ReserveStock reserves atomically and invalidates cache on success", async () => {
    const id1 = new mongoose.Types.ObjectId().toString();
    const id2 = new mongoose.Types.ObjectId().toString();
    const db = new Map([
      [id1, { _id: id1, stock: 10, reservedStock: 0 }],
      [id2, { _id: id2, stock: 5, reservedStock: 0 }],
    ]);
    const invalidated = [];

    const fakeModel = {
      async findOneAndUpdate(query, update) {
        const doc = db.get(String(query._id));
        if (!doc || doc.stock < query.stock.$gte) return null;
        doc.stock += update.$inc.stock;
        doc.reservedStock += update.$inc.reservedStock;
        return { ...doc };
      },
    };

    const { ReserveStock } = createInventoryHandlers({
      ProductModel: fakeModel,
      invalidateProductFn: async (id) => invalidated.push(id),
    });

    const response = await new Promise((resolve, reject) => {
      ReserveStock(
        {
          request: {
            order_id: "order-1",
            items: [
              { product_id: id1, quantity: 4 },
              { product_id: id2, quantity: 2 },
            ],
          },
        },
        (err, res) => (err ? reject(err) : resolve(res))
      );
    });

    assert.equal(response.success, true);
    assert.equal(db.get(id1).stock, 6);
    assert.equal(db.get(id1).reservedStock, 4);
    assert.equal(db.get(id2).stock, 3);
    assert.equal(db.get(id2).reservedStock, 2);
    assert.deepEqual(invalidated.sort(), [id1, id2].sort());
  });

  it("ReserveStock rolls back previously reserved items when a later item fails", async () => {
    const id1 = new mongoose.Types.ObjectId().toString();
    const id2 = new mongoose.Types.ObjectId().toString();
    const db = new Map([
      [id1, { _id: id1, stock: 10, reservedStock: 0 }],
      [id2, { _id: id2, stock: 1, reservedStock: 0 }],
    ]);
    const invalidated = [];

    const fakeModel = {
      async findOneAndUpdate(query, update) {
        const doc = db.get(String(query._id));
        if (!doc || doc.stock < query.stock.$gte) return null;
        doc.stock += update.$inc.stock;
        doc.reservedStock += update.$inc.reservedStock;
        return { ...doc };
      },
      async findByIdAndUpdate(id, update) {
        const doc = db.get(String(id));
        doc.stock += update.$inc.stock;
        doc.reservedStock += update.$inc.reservedStock;
        return { ...doc };
      },
    };

    const { ReserveStock } = createInventoryHandlers({
      ProductModel: fakeModel,
      invalidateProductFn: async (id) => invalidated.push(id),
    });

    const response = await new Promise((resolve, reject) => {
      ReserveStock(
        {
          request: {
            order_id: "order-2",
            items: [
              { product_id: id1, quantity: 4 },
              { product_id: id2, quantity: 5 },
            ],
          },
        },
        (err, res) => (err ? reject(err) : resolve(res))
      );
    });

    assert.equal(response.success, false);
    assert.match(response.message, /Insufficient stock/);
    // Rolled back to original values
    assert.equal(db.get(id1).stock, 10);
    assert.equal(db.get(id1).reservedStock, 0);
    assert.equal(invalidated.length, 0);
  });

  it("ReleaseStock increments stock, clamps reservedStock >= 0, and invalidates cache", async () => {
    const id1 = new mongoose.Types.ObjectId().toString();
    const updates = [];
    const invalidated = [];

    const fakeModel = {
      async findOneAndUpdate(query, pipeline) {
        updates.push({ query, pipeline });
        return { _id: query._id };
      },
    };

    const { ReleaseStock } = createInventoryHandlers({
      ProductModel: fakeModel,
      invalidateProductFn: async (id) => invalidated.push(id),
    });

    const response = await new Promise((resolve, reject) => {
      ReleaseStock(
        {
          request: {
            order_id: "order-3",
            items: [{ product_id: id1, quantity: 3 }],
          },
        },
        (err, res) => (err ? reject(err) : resolve(res))
      );
    });

    assert.equal(response.released, true);
    assert.equal(updates.length, 1);
    assert.equal(Array.isArray(updates[0].pipeline), true);
    assert.deepEqual(invalidated, [id1]);

    // Also verify releaseStockItems accepts camelCase productId from RabbitMQ payment.failed events
    const res = await releaseStockItems([{ productId: id1, quantity: 2 }], {
      ProductModel: fakeModel,
      invalidateProductFn: async (id) => invalidated.push(id),
    });
    assert.equal(res.released, true);
    assert.equal(res.count, 1);
  });
});
