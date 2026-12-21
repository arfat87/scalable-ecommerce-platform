import mongoose from "mongoose";
import Product from "../models/product.model.js";
import { getOrLoadProduct, invalidateProduct } from "../cache/product.cache.js";
import { AppError } from "../../../../shared/errors/index.js";

const SORT_MAP = {
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  name_asc: { name: 1 },
  name_desc: { name: -1 },
};

function parseSort(sortParam) {
  if (!sortParam || typeof sortParam !== "string") {
    return { createdAt: -1 };
  }
  if (SORT_MAP[sortParam]) {
    return SORT_MAP[sortParam];
  }
  const desc = sortParam.startsWith("-");
  const field = desc ? sortParam.slice(1) : sortParam;
  const allowedFields = new Set(["price", "createdAt", "updatedAt", "name", "stock"]);
  if (allowedFields.has(field)) {
    return { [field]: desc ? -1 : 1 };
  }
  return { createdAt: -1 };
}

export function requireAdmin(req, _res, next) {
  const role = req.headers["x-user-role"];
  if (role !== "ADMIN") {
    return next(new AppError(403, "FORBIDDEN", "Admin privileges required"));
  }
  return next();
}

export function createProductController({
  ProductModel = Product,
  getOrLoad = getOrLoadProduct,
  invalidate = invalidateProduct,
} = {}) {
  async function listProducts(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
      const skip = (page - 1) * limit;

      const filter = { isActive: true };

      if (req.query.category && String(req.query.category).trim()) {
        filter.category = String(req.query.category).trim();
      }

      const minPrice = req.query.minPrice !== undefined ? Number(req.query.minPrice) : undefined;
      const maxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : undefined;

      if ((minPrice !== undefined && !Number.isNaN(minPrice)) || (maxPrice !== undefined && !Number.isNaN(maxPrice))) {
        filter.price = {};
        if (minPrice !== undefined && !Number.isNaN(minPrice)) {
          filter.price.$gte = minPrice;
        }
        if (maxPrice !== undefined && !Number.isNaN(maxPrice)) {
          filter.price.$lte = maxPrice;
        }
      }

      if (req.query.q && String(req.query.q).trim()) {
        filter.$text = { $search: String(req.query.q).trim() };
      }

      const sort = parseSort(req.query.sort);

      const [items, total] = await Promise.all([
        ProductModel.find(filter).sort(sort).skip(skip).limit(limit).lean(),
        ProductModel.countDocuments(filter),
      ]);

      return res.status(200).json({
        items,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit) || 1,
        },
      });
    } catch (err) {
      return next(err);
    }
  }

  async function getProductById(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return next(new AppError(400, "INVALID_PRODUCT_ID", "Invalid product ID format"));
      }

      const { product } = await getOrLoad(id, () => ProductModel.findById(id).lean());
      if (!product) {
        return next(new AppError(404, "PRODUCT_NOT_FOUND", "Product not found"));
      }

      return res.status(200).json(product);
    } catch (err) {
      return next(err);
    }
  }

  async function createProduct(req, res, next) {
    try {
      const { name, description, sku, category, price, stock, reservedStock, imageUrl, isActive } = req.body || {};

      if (!name || !sku || !category || price === undefined || price === null) {
        return next(
          new AppError(400, "VALIDATION_ERROR", "Fields name, sku, category, and price are required")
        );
      }

      if (Number(price) < 0 || (stock !== undefined && Number(stock) < 0)) {
        return next(new AppError(400, "VALIDATION_ERROR", "Price and stock must be non-negative"));
      }

      const product = await ProductModel.create({
        name,
        description,
        sku,
        category,
        price: Number(price),
        stock: stock !== undefined ? Number(stock) : 0,
        reservedStock: reservedStock !== undefined ? Number(reservedStock) : 0,
        imageUrl,
        isActive: isActive !== undefined ? Boolean(isActive) : true,
      });

      return res.status(201).json(product);
    } catch (err) {
      if (err?.code === 11000) {
        return next(new AppError(409, "DUPLICATE_SKU", "A product with this SKU already exists"));
      }
      if (err?.name === "ValidationError") {
        return next(new AppError(400, "VALIDATION_ERROR", err.message));
      }
      return next(err);
    }
  }

  async function updateProduct(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return next(new AppError(400, "INVALID_PRODUCT_ID", "Invalid product ID format"));
      }

      const allowed = [
        "name",
        "description",
        "sku",
        "category",
        "price",
        "stock",
        "reservedStock",
        "imageUrl",
        "isActive",
      ];
      const updates = {};
      for (const field of allowed) {
        if (req.body && req.body[field] !== undefined) {
          updates[field] = req.body[field];
        }
      }

      if (updates.price !== undefined && Number(updates.price) < 0) {
        return next(new AppError(400, "VALIDATION_ERROR", "Price must be non-negative"));
      }
      if (updates.stock !== undefined && Number(updates.stock) < 0) {
        return next(new AppError(400, "VALIDATION_ERROR", "Stock must be non-negative"));
      }

      const updated = await ProductModel.findByIdAndUpdate(id, updates, {
        new: true,
        runValidators: true,
      });

      if (!updated) {
        return next(new AppError(404, "PRODUCT_NOT_FOUND", "Product not found"));
      }

      await invalidate(id);
      return res.status(200).json(updated);
    } catch (err) {
      if (err?.code === 11000) {
        return next(new AppError(409, "DUPLICATE_SKU", "A product with this SKU already exists"));
      }
      if (err?.name === "ValidationError") {
        return next(new AppError(400, "VALIDATION_ERROR", err.message));
      }
      return next(err);
    }
  }

  async function deleteProduct(req, res, next) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return next(new AppError(400, "INVALID_PRODUCT_ID", "Invalid product ID format"));
      }

      const deleted = await ProductModel.findByIdAndDelete(id);
      if (!deleted) {
        return next(new AppError(404, "PRODUCT_NOT_FOUND", "Product not found"));
      }

      await invalidate(id);
      return res.status(200).json({ message: "Product deleted", id });
    } catch (err) {
      return next(err);
    }
  }

  return {
    listProducts,
    getProductById,
    createProduct,
    updateProduct,
    deleteProduct,
  };
}

const defaultController = createProductController();

export const {
  listProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
} = defaultController;
