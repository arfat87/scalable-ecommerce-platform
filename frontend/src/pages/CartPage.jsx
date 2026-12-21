import React, { useState } from "react";
import {
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  ArrowRight,
  Package,
} from "lucide-react";
import { useCart } from "../context/CartContext.jsx";
import { useAuth } from "../context/AuthContext.jsx";

export default function CartPage({ onNavigate, onNotify }) {
  const { cart, loading, updateQuantity, removeItem, clearCart } = useCart();
  const { isAuthenticated } = useAuth();
  const [busyId, setBusyId] = useState(null);

  const handleQty = async (productId, nextQty) => {
    setBusyId(productId);
    try {
      await updateQuantity(productId, nextQty);
    } catch (err) {
      onNotify?.(err.message || "Failed to update quantity", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (productId, name) => {
    setBusyId(productId);
    try {
      await removeItem(productId);
      onNotify?.(`Removed "${name}" from cart`, "info");
    } catch (err) {
      onNotify?.(err.message || "Failed to remove item", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleClear = async () => {
    await clearCart();
    onNotify?.("Cart cleared", "info");
  };

  const handleCheckout = () => {
    if (!isAuthenticated) {
      onNotify?.("Please sign in to proceed to checkout", "info");
      onNavigate("auth");
      return;
    }
    onNavigate("orders");
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Shopping Cart
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {cart.itemCount} {cart.itemCount === 1 ? "item" : "items"} in your
            cart
            {!isAuthenticated && " (Guest session)"}
          </p>
        </div>
        {cart.items.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            className="text-sm font-medium text-red-600 hover:text-red-700"
          >
            Clear Cart
          </button>
        )}
      </div>

      {loading && cart.items.length === 0 ? (
        <div className="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white" />
      ) : cart.items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center">
          <ShoppingCart className="h-12 w-12 text-slate-300" />
          <h2 className="mt-3 text-lg font-semibold text-slate-800">
            Your cart is empty
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Explore the catalog and add products to get started.
          </p>
          <button
            type="button"
            onClick={() => onNavigate("catalog")}
            className="mt-5 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
          >
            Browse Catalog
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          {/* Items */}
          <div className="space-y-4 lg:col-span-2">
            {cart.items.map((item) => {
              const busy = busyId === item.productId;
              const lineTotal =
                Number(item.unitPrice || 0) * Number(item.quantity || 0);
              return (
                <div
                  key={item.productId}
                  className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center"
                >
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-300">
                        <Package className="h-8 w-8" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-base font-semibold text-slate-900">
                      {item.name}
                    </h3>
                    <p className="mt-0.5 text-sm text-slate-500">
                      ₹{Number(item.unitPrice || 0).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                      })}{" "}
                      each
                    </p>
                  </div>

                  {/* Quantity Controls */}
                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    <div className="flex items-center rounded-lg border border-slate-200">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleQty(item.productId, Number(item.quantity) - 1)
                        }
                        className="p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-[2.25rem] text-center text-sm font-semibold text-slate-900">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleQty(item.productId, Number(item.quantity) + 1)
                        }
                        className="p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                        aria-label="Increase quantity"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="w-24 text-right font-semibold text-slate-900">
                      ₹{lineTotal.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                      })}
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRemove(item.productId, item.name)}
                      className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                      aria-label="Remove item"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Summary */}
          <div className="lg:col-span-1">
            <div className="sticky top-24 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-900">
                Order Summary
              </h2>

              <div className="mt-4 space-y-2.5 border-b border-slate-100 pb-4 text-sm">
                <div className="flex justify-between text-slate-600">
                  <span>Items ({cart.itemCount})</span>
                  <span>
                    ₹{Number(cart.subtotal || 0).toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Shipping</span>
                  <span className="font-medium text-emerald-600">Free</span>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between text-base font-bold text-slate-900">
                <span>Subtotal</span>
                <span>
                  ₹{Number(cart.subtotal || 0).toLocaleString("en-IN", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>

              <button
                type="button"
                onClick={handleCheckout}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
              >
                Proceed to Checkout
                <ArrowRight className="h-4 w-4" />
              </button>

              {!isAuthenticated && (
                <p className="mt-3 text-center text-xs text-slate-500">
                  You will be asked to sign in before placing your order.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
