import path from "node:path";
import { fileURLToPath } from "node:url";
import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROTO_PATH = path.resolve(__dirname, "../../../../contracts/proto/inventory.proto");
const GRPC_TIMEOUT_MS = Number(process.env.INVENTORY_GRPC_TIMEOUT_MS || 2500);

let client = null;

function isGrpcEnabled() {
  return String(process.env.INVENTORY_GRPC_ENABLED || "false").toLowerCase() === "true";
}

function getClient() {
  if (client) return client;
  const packageDef = protoLoader.loadSync(PROTO_PATH, {
    keepCase: true,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const proto = grpc.loadPackageDefinition(packageDef).inventory;
  const target = process.env.PRODUCT_GRPC_URL || `product-service:${process.env.PRODUCT_GRPC_PORT || 50051}`;
  client = new proto.InventoryService(target, grpc.credentials.createInsecure());
  return client;
}

function toStockItems(items) {
  return items.map((item) => ({
    product_id: String(item.productId),
    quantity: Number(item.quantity),
  }));
}

function invokeUnary(method, request) {
  return new Promise((resolve, reject) => {
    const deadline = new Date(Date.now() + GRPC_TIMEOUT_MS);
    getClient()[method](request, { deadline }, (err, response) => {
      if (err) return reject(err);
      resolve(response);
    });
  });
}

export async function checkStock(items, logger = console) {
  if (!isGrpcEnabled()) {
    logger.info?.("Inventory gRPC disabled (mock mode), assuming stock available");
    return { available: true, unavailable_product_ids: [], mocked: true };
  }
  return invokeUnary("CheckStock", { items: toStockItems(items) });
}

export async function reserveStock(orderId, items, logger = console) {
  if (!isGrpcEnabled()) {
    logger.info?.("Inventory gRPC disabled (mock mode), skipping stock reservation", { orderId });
    return { success: true, message: "Mock stock reserved", mocked: true };
  }
  return invokeUnary("ReserveStock", { order_id: String(orderId), items: toStockItems(items) });
}

export async function releaseStock(orderId, items, logger = console) {
  if (!isGrpcEnabled()) {
    logger.info?.("Inventory gRPC disabled (mock mode), skipping stock release", { orderId });
    return { released: true, mocked: true };
  }
  return invokeUnary("ReleaseStock", { order_id: String(orderId), items: toStockItems(items) });
}
