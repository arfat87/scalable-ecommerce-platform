import path from "path";
import { fileURLToPath } from "url";
import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import mongoose from "mongoose";
import Product from "../models/product.model.js";
import { invalidateProduct } from "../cache/product.cache.js";
import { createLogger } from "../../../../shared/logger/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROTO_PATH = path.resolve(__dirname, "../../../../contracts/proto/inventory.proto");

const defaultLogger = createLogger("product-service");

export function loadInventoryProto() {
  const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
    keepCase: true,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const protoDescriptor = grpc.loadPackageDefinition(packageDefinition);
  return protoDescriptor.inventory;
}

export async function releaseStockItems(
  items = [],
  { ProductModel = Product, invalidateProductFn = invalidateProduct, logger = defaultLogger } = {}
) {
  if (!Array.isArray(items) || items.length === 0) {
    return { released: true, count: 0 };
  }

  let releasedCount = 0;

  for (const item of items) {
    const productId = item?.product_id || item?.productId;
    const quantity = Number(item?.quantity);

    if (!productId || !mongoose.Types.ObjectId.isValid(productId) || !Number.isFinite(quantity) || quantity <= 0) {
      logger.warn("Skipping invalid item during stock release", { productId, quantity });
      continue;
    }

    await ProductModel.findOneAndUpdate(
      { _id: productId },
      [
        {
          $set: {
            stock: { $add: [{ $ifNull: ["$stock", 0] }, quantity] },
            reservedStock: {
              $max: [0, { $subtract: [{ $ifNull: ["$reservedStock", 0] }, quantity] }],
            },
          },
        },
      ],
      { new: true }
    );

    await invalidateProductFn(String(productId));
    releasedCount += 1;
  }

  return { released: true, count: releasedCount };
}

export function createInventoryHandlers({
  ProductModel = Product,
  invalidateProductFn = invalidateProduct,
  logger = defaultLogger,
} = {}) {
  async function CheckStock(call, callback) {
    try {
      const items = call.request?.items || [];
      if (items.length === 0) {
        return callback(null, { available: true, unavailable_product_ids: [] });
      }

      const validIds = [];
      const unavailableSet = new Set();

      for (const item of items) {
        const productId = item?.product_id || item?.productId;
        const quantity = Number(item?.quantity);
        if (!productId || !mongoose.Types.ObjectId.isValid(productId) || !Number.isFinite(quantity) || quantity <= 0) {
          if (productId) unavailableSet.add(String(productId));
          continue;
        }
        validIds.push(productId);
      }

      const products = validIds.length > 0 ? await ProductModel.find({ _id: { $in: validIds } }).lean() : [];
      const productMap = new Map(products.map((p) => [String(p._id), p]));

      for (const item of items) {
        const productId = String(item?.product_id || item?.productId || "");
        const quantity = Number(item?.quantity);
        if (!productId || unavailableSet.has(productId)) continue;

        const product = productMap.get(productId);
        if (!product || product.isActive === false || product.stock < quantity) {
          unavailableSet.add(productId);
        }
      }

      const unavailable_product_ids = Array.from(unavailableSet);
      return callback(null, {
        available: unavailable_product_ids.length === 0,
        unavailable_product_ids,
      });
    } catch (err) {
      logger.error("gRPC CheckStock error", { error: err.message });
      return callback({ code: grpc.status.INTERNAL, message: err.message });
    }
  }

  async function ReserveStock(call, callback) {
    const reserved = [];
    const orderId = call.request?.order_id || call.request?.orderId || "";

    try {
      const items = call.request?.items || [];
      if (items.length === 0) {
        return callback(null, { success: true, message: "No items to reserve" });
      }

      for (const item of items) {
        const productId = item?.product_id || item?.productId;
        const quantity = Number(item?.quantity);

        if (!productId || !mongoose.Types.ObjectId.isValid(productId) || !Number.isFinite(quantity) || quantity <= 0) {
          await rollbackReserved(reserved, ProductModel, logger);
          return callback(null, {
            success: false,
            message: `Invalid product or quantity for product ${productId || "unknown"}`,
          });
        }

        const updated = await ProductModel.findOneAndUpdate(
          { _id: productId, isActive: { $ne: false }, stock: { $gte: quantity } },
          { $inc: { stock: -quantity, reservedStock: quantity } },
          { new: true }
        );

        if (!updated) {
          await rollbackReserved(reserved, ProductModel, logger);
          return callback(null, {
            success: false,
            message: `Insufficient stock for product ${productId}`,
          });
        }

        reserved.push({ productId: String(productId), quantity });
      }

      await Promise.all(reserved.map((r) => invalidateProductFn(r.productId)));

      logger.info("Reserved stock for order", { orderId, itemCount: reserved.length });
      return callback(null, { success: true, message: "Stock reserved successfully" });
    } catch (err) {
      await rollbackReserved(reserved, ProductModel, logger);
      logger.error("gRPC ReserveStock error", { orderId, error: err.message });
      return callback({ code: grpc.status.INTERNAL, message: err.message });
    }
  }

  async function ReleaseStock(call, callback) {
    const orderId = call.request?.order_id || call.request?.orderId || "";
    try {
      const items = call.request?.items || [];
      await releaseStockItems(items, { ProductModel, invalidateProductFn, logger });
      logger.info("Released stock for order", { orderId, itemCount: items.length });
      return callback(null, { released: true });
    } catch (err) {
      logger.error("gRPC ReleaseStock error", { orderId, error: err.message });
      return callback({ code: grpc.status.INTERNAL, message: err.message });
    }
  }

  return { CheckStock, ReserveStock, ReleaseStock };
}

async function rollbackReserved(reserved, ProductModel, logger) {
  for (const item of reserved) {
    try {
      await ProductModel.findByIdAndUpdate(item.productId, {
        $inc: { stock: item.quantity, reservedStock: -item.quantity },
      });
    } catch (err) {
      logger.error("Failed to rollback reserved stock", {
        productId: item.productId,
        quantity: item.quantity,
        error: err.message,
      });
    }
  }
}

export function startGrpcServer({
  port = process.env.PRODUCT_GRPC_PORT || 50051,
  logger = defaultLogger,
  ProductModel = Product,
  invalidateProductFn = invalidateProduct,
} = {}) {
  const inventoryProto = loadInventoryProto();
  const server = new grpc.Server();
  const handlers = createInventoryHandlers({ ProductModel, invalidateProductFn, logger });

  server.addService(inventoryProto.InventoryService.service, handlers);

  const address = `0.0.0.0:${port}`;
  return new Promise((resolve, reject) => {
    server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (err, boundPort) => {
      if (err) {
        return reject(err);
      }
      logger.info(`Inventory gRPC server listening on 0.0.0.0:${boundPort}`);
      return resolve(server);
    });
  });
}

export function shutdownGrpcServer(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      server.forceShutdown();
      resolve();
    }, 5000);
    server.tryShutdown(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
