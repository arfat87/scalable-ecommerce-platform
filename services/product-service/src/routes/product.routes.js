import { Router } from "express";
import {
  listProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  requireAdmin,
} from "../controllers/product.controller.js";

const router = Router();

// Public routes
router.get("/", listProducts);
router.get("/:id", getProductById);

// Admin-only routes
router.post("/", requireAdmin, createProduct);
router.put("/:id", requireAdmin, updateProduct);
router.delete("/:id", requireAdmin, deleteProduct);

export default router;
