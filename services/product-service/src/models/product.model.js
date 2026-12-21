import mongoose from "mongoose";

export const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Product name is required"],
      trim: true,
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    sku: {
      type: String,
      required: [true, "Product SKU is required"],
      unique: true,
      trim: true,
    },
    category: {
      type: String,
      required: [true, "Product category is required"],
      index: true,
      trim: true,
    },
    price: {
      type: Number,
      required: [true, "Product price is required"],
      min: [0, "Price must be >= 0"],
    },
    stock: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Stock must be >= 0"],
    },
    reservedStock: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Reserved stock must be >= 0"],
    },
    imageUrl: {
      type: String,
      default: "",
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

productSchema.index({ name: "text", description: "text" });

export const Product = mongoose.models.Product || mongoose.model("Product", productSchema);
export default Product;
