import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { cartApi } from "../api/client.js";
import { useAuth } from "./AuthContext.jsx";

const CartContext = createContext(null);

const EMPTY_CART = { items: [], itemCount: 0, subtotal: 0 };

function normalizeCart(data) {
  if (!data) return EMPTY_CART;
  const cart = data.cart || data;
  const items = Array.isArray(cart.items) ? cart.items : [];
  const itemCount =
    typeof cart.itemCount === "number"
      ? cart.itemCount
      : items.reduce((sum, i) => sum + Number(i.quantity || 0), 0);
  const subtotal =
    typeof cart.subtotal === "number"
      ? cart.subtotal
      : Number(
          items
            .reduce(
              (sum, i) => sum + Number(i.unitPrice || 0) * Number(i.quantity || 0),
              0
            )
            .toFixed(2)
        );
  return { items, itemCount, subtotal };
}

export function CartProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const [cart, setCart] = useState(EMPTY_CART);
  const [loading, setLoading] = useState(false);

  const fetchCart = useCallback(async () => {
    setLoading(true);
    try {
      const data = await cartApi.get();
      setCart(normalizeCart(data));
    } catch {
      setCart(EMPTY_CART);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading) {
      fetchCart();
    }
  }, [authLoading, user?.id, fetchCart]);

  const addItem = async (product, quantity = 1) => {
    const productId = String(product._id || product.id);
    const data = await cartApi.addItem({
      productId,
      name: product.name,
      unitPrice: Number(product.price),
      quantity,
      imageUrl: product.imageUrl || "",
    });
    const updated = normalizeCart(data);
    setCart(updated);
    return updated;
  };

  const updateQuantity = async (productId, quantity) => {
    const data = await cartApi.updateItem(String(productId), quantity);
    const updated = normalizeCart(data);
    setCart(updated);
    return updated;
  };

  const removeItem = async (productId) => {
    const data = await cartApi.removeItem(String(productId));
    const updated = normalizeCart(data);
    setCart(updated);
    return updated;
  };

  const clearCart = async () => {
    try {
      const data = await cartApi.clear();
      setCart(normalizeCart(data));
    } catch {
      setCart(EMPTY_CART);
    }
  };

  return (
    <CartContext.Provider
      value={{
        cart,
        loading,
        fetchCart,
        addItem,
        updateQuantity,
        removeItem,
        clearCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
