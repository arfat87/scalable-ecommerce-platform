import React, { useState, useEffect, useCallback } from "react";
import {
  CreditCard,
  Package,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
} from "lucide-react";
import { ordersApi, paymentsApi, generateUUID } from "../api/client.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useCart } from "../context/CartContext.jsx";

const STATUS_BADGE = {
  PAID: {
    label: "PAID",
    cls: "bg-emerald-100 text-emerald-800",
    icon: CheckCircle2,
  },
  PENDING: {
    label: "PENDING",
    cls: "bg-amber-100 text-amber-800",
    icon: Clock,
  },
  CANCELLED: {
    label: "CANCELLED",
    cls: "bg-red-100 text-red-700",
    icon: XCircle,
  },
};

export default function OrdersPage({ onNavigate, onNotify }) {
  const { isAuthenticated } = useAuth();
  const { cart, fetchCart } = useCart();

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [payingOrderId, setPayingOrderId] = useState(null);
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [lastPaymentResult, setLastPaymentResult] = useState(null);

  const loadOrders = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await ordersApi.list();
      setOrders(Array.isArray(data?.orders) ? data.orders : []);
    } catch (err) {
      onNotify?.(err.message || "Failed to load orders", "error");
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, onNotify]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <Package className="mx-auto h-12 w-12 text-slate-300" />
        <h2 className="mt-3 text-xl font-bold text-slate-900">
          Sign in to view orders & checkout
        </h2>
        <button
          type="button"
          onClick={() => onNavigate("auth")}
          className="mt-5 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
        >
          Go to Login
        </button>
      </div>
    );
  }

  const handleCheckoutAndPay = async () => {
    if (cart.items.length === 0 || processing) return;
    setProcessing(true);
    setLastPaymentResult(null);

    try {
      // 1. Place Order
      const orderItems = cart.items.map((item) => ({
        productId: String(item.productId),
        name: item.name,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unitPrice),
      }));
      const orderRes = await ordersApi.create(orderItems);
      const order = orderRes?.order || orderRes;

      // 2. Trigger Sandbox Payment with unique Idempotency-Key
      const idempotencyKey = generateUUID();
      const payRes = await paymentsApi.pay(
        {
          orderId: order.id,
          amount: Number(order.total_amount),
          simulateFailure,
        },
        idempotencyKey
      );

      const payment = payRes?.payment;
      setLastPaymentResult({
        orderId: order.id,
        status: payment?.status || (simulateFailure ? "FAILED" : "SUCCEEDED"),
        providerRef: payment?.provider_ref,
        amount: order.total_amount,
      });

      if (payment?.status === "SUCCEEDED") {
        onNotify?.(`Order #${order.id} placed & paid successfully!`, "success");
      } else {
        onNotify?.(
          `Order #${order.id} created, but sandbox payment failed (simulated).`,
          "error"
        );
      }

      // Refresh orders & cart immediately, then again briefly after async Saga event settles
      await Promise.all([loadOrders(), fetchCart()]);
      setTimeout(() => {
        loadOrders();
        fetchCart();
      }, 900);
    } catch (err) {
      onNotify?.(err.message || "Checkout failed", "error");
    } finally {
      setProcessing(false);
    }
  };

  const handlePayPendingOrder = async (order) => {
    setPayingOrderId(order.id);
    setLastPaymentResult(null);
    try {
      const payRes = await paymentsApi.pay(
        {
          orderId: order.id,
          amount: Number(order.total_amount),
          simulateFailure,
        },
        generateUUID()
      );
      const payment = payRes?.payment;
      setLastPaymentResult({
        orderId: order.id,
        status: payment?.status || (simulateFailure ? "FAILED" : "SUCCEEDED"),
        providerRef: payment?.provider_ref,
        amount: order.total_amount,
      });

      if (payment?.status === "SUCCEEDED") {
        onNotify?.(`Payment succeeded for Order #${order.id}`, "success");
      } else {
        onNotify?.(`Payment declined for Order #${order.id}`, "error");
      }

      await loadOrders();
      setTimeout(() => loadOrders(), 900);
    } catch (err) {
      onNotify?.(err.message || "Payment failed", "error");
    } finally {
      setPayingOrderId(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Checkout & Orders
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Complete checkout with sandbox payments and track your order saga
            status.
          </p>
        </div>
        <button
          type="button"
          onClick={loadOrders}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh Status
        </button>
      </div>

      {/* Checkout Card when cart has items */}
      {cart.items.length > 0 && (
        <div className="mb-8 rounded-2xl border border-brand-100 bg-white p-6 shadow-sm">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div className="flex-1">
              <div className="flex items-center gap-2 text-brand-700">
                <CreditCard className="h-5 w-5" />
                <h2 className="text-lg font-bold text-slate-900">
                  Ready to Checkout ({cart.itemCount}{" "}
                  {cart.itemCount === 1 ? "item" : "items"})
                </h2>
              </div>
              <ul className="mt-3 space-y-1 text-sm text-slate-600">
                {cart.items.map((item) => (
                  <li key={item.productId} className="flex justify-between max-w-md">
                    <span>
                      {item.name} × {item.quantity}
                    </span>
                    <span className="font-medium text-slate-800">
                      ₹{(Number(item.unitPrice) * Number(item.quantity)).toLocaleString(
                        "en-IN",
                        { minimumFractionDigits: 2 }
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col items-start gap-3 rounded-xl bg-slate-50 p-4 sm:min-w-[280px]">
              <div className="flex w-full items-center justify-between">
                <span className="text-sm font-medium text-slate-600">
                  Order Total
                </span>
                <span className="text-xl font-bold text-slate-900">
                  ₹{Number(cart.subtotal || 0).toLocaleString("en-IN", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={simulateFailure}
                  onChange={(e) => setSimulateFailure(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <span>Simulate Payment Failure (Sandbox Toggle)</span>
              </label>

              <button
                type="button"
                disabled={processing}
                onClick={handleCheckoutAndPay}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-60"
              >
                <CreditCard className="h-4 w-4" />
                {processing ? "Processing Order & Payment..." : "Place Order & Pay"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Result Banner */}
      {lastPaymentResult && (
        <div
          className={`mb-6 flex items-start gap-3 rounded-xl border p-4 text-sm ${
            lastPaymentResult.status === "SUCCEEDED"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {lastPaymentResult.status === "SUCCEEDED" ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          )}
          <div>
            <p className="font-semibold">
              Payment {lastPaymentResult.status} for Order #
              {lastPaymentResult.orderId}
            </p>
            <p className="mt-0.5 text-xs opacity-90">
              Amount: ₹{Number(lastPaymentResult.amount).toLocaleString("en-IN", {
                minimumFractionDigits: 2,
              })}
              {lastPaymentResult.providerRef &&
                ` • Ref: ${lastPaymentResult.providerRef}`}
            </p>
          </div>
        </div>
      )}

      {/* Order History */}
      <div>
        <h2 className="mb-4 text-lg font-semibold text-slate-900">
          Order History
        </h2>

        {loading ? (
          <div className="space-y-4">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white"
              />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white py-14 text-center">
            <Package className="h-12 w-12 text-slate-300" />
            <h3 className="mt-3 text-base font-semibold text-slate-800">
              No orders yet
            </h3>
            <p className="mt-1 text-sm text-slate-500">
              Add items to your cart and place your first order.
            </p>
            <button
              type="button"
              onClick={() => onNavigate("catalog")}
              className="mt-4 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              Shop Now
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => {
              const badge =
                STATUS_BADGE[order.status] || STATUS_BADGE.PENDING;
              const BadgeIcon = badge.icon;
              const items = Array.isArray(order.items) ? order.items : [];

              return (
                <div
                  key={order.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <span className="text-base font-bold text-slate-900">
                        Order #{order.id}
                      </span>
                      <span className="ml-3 text-xs text-slate-500">
                        {order.created_at
                          ? new Date(order.created_at).toLocaleString()
                          : ""}
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${badge.cls}`}
                      >
                        <BadgeIcon className="h-3.5 w-3.5" />
                        {badge.label}
                      </span>
                      <span className="text-base font-bold text-slate-900">
                        ₹{Number(order.total_amount || 0).toLocaleString(
                          "en-IN",
                          { minimumFractionDigits: 2 }
                        )}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                    <ul className="space-y-1 text-sm text-slate-600">
                      {items.map((item, idx) => (
                        <li key={`${order.id}-${item.productId || idx}`}>
                          <span className="font-medium text-slate-800">
                            {item.name || `Product ${item.productId}`}
                          </span>{" "}
                          × {item.quantity} — ₹
                          {Number(item.unitPrice || 0).toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                          })}
                        </li>
                      ))}
                    </ul>

                    {order.status === "PENDING" && (
                      <button
                        type="button"
                        disabled={payingOrderId === order.id}
                        onClick={() => handlePayPendingOrder(order)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        {payingOrderId === order.id
                          ? "Paying..."
                          : "Pay Now (Sandbox)"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
