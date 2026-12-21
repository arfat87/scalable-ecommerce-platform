import React, { useState } from "react";
import {
  ShoppingBag,
  ShoppingCart,
  Package,
  User,
  Shield,
  LogIn,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { useCart } from "../context/CartContext.jsx";

export default function Navbar({ currentPage, onNavigate, onNotify }) {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();
  const { cart } = useCart();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    onNotify?.("Logged out successfully", "info");
    onNavigate("catalog");
    setMobileOpen(false);
  };

  const navItems = [
    { id: "catalog", label: "Catalog", icon: ShoppingBag, show: true },
    {
      id: "cart",
      label: "Cart",
      icon: ShoppingCart,
      badge: cart.itemCount,
      show: true,
    },
    { id: "orders", label: "Orders", icon: Package, show: isAuthenticated },
    { id: "profile", label: "Profile", icon: User, show: isAuthenticated },
    { id: "admin", label: "Admin", icon: Shield, show: isAdmin },
  ].filter((item) => item.show);

  const go = (id) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Brand */}
        <button
          type="button"
          onClick={() => go("catalog")}
          className="flex items-center gap-2.5 text-left focus:outline-none"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <ShoppingBag className="h-5 w-5" />
          </span>
          <div>
            <span className="block text-lg font-bold tracking-tight text-slate-900">
              ShopScale
            </span>
            <span className="hidden text-[11px] font-medium text-slate-400 sm:block">
              Cloud Storefront
            </span>
          </div>
        </button>

        {/* Desktop Nav */}
        <nav className="hidden items-center gap-1 md:flex">
          {navItems.map(({ id, label, icon: Icon, badge }) => {
            const active = currentPage === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => go(id)}
                className={`relative flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-brand-50 text-brand-700"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
                {typeof badge === "number" && badge > 0 && (
                  <span className="ml-0.5 inline-flex min-w-[20px] items-center justify-center rounded-full bg-brand-600 px-1.5 py-0.5 text-xs font-semibold text-white">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Auth Actions */}
        <div className="hidden items-center gap-3 md:flex">
          {isAuthenticated ? (
            <>
              <div className="text-right">
                <p className="text-sm font-medium text-slate-800 leading-tight">
                  {user.name}
                </p>
                <p className="text-xs text-slate-500">
                  {user.role === "ADMIN" ? "Administrator" : user.email}
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
              >
                <LogOut className="h-4 w-4" />
                Logout
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => go("auth")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-brand-700"
            >
              <LogIn className="h-4 w-4" />
              Login / Register
            </button>
          )}
        </div>

        {/* Mobile menu button */}
        <button
          type="button"
          onClick={() => setMobileOpen((o) => !o)}
          className="inline-flex items-center justify-center rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>

      {/* Mobile Nav */}
      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            {navItems.map(({ id, label, icon: Icon, badge }) => {
              const active = currentPage === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => go(id)}
                  className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium ${
                    active
                      ? "bg-brand-50 text-brand-700"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {label}
                  </span>
                  {typeof badge === "number" && badge > 0 && (
                    <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-semibold text-white">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="mt-2 border-t border-slate-100 pt-2">
              {isAuthenticated ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50"
                >
                  <LogOut className="h-4 w-4" />
                  Logout ({user.name})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => go("auth")}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2.5 text-sm font-medium text-white"
                >
                  <LogIn className="h-4 w-4" />
                  Login / Register
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
