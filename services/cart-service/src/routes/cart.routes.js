import { Router } from "express";
import { createCartController } from "../controllers/cart.controller.js";

export function createCartRoutes(redis) {
  const router = Router();
  const controller = createCartController(redis);

  router.get("/", controller.getCart);
  router.post("/items", controller.addItem);
  router.put("/items/:productId", controller.updateItem);
  router.delete("/items/:productId", controller.removeItem);
  router.delete("/", controller.clearCart);

  return router;
}
