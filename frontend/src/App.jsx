import React, { useState, useEffect, useCallback, useRef } from "react";
import { AuthProvider } from "./context/AuthContext.jsx";
import { CartProvider } from "./context/CartContext.jsx";
import Navbar from "./components/Navbar.jsx";
import Toast from "./components/Toast.jsx";
import CatalogPage from "./pages/CatalogPage.jsx";
import AuthPage from "./pages/AuthPage.jsx";
import CartPage from "./pages/CartPage.jsx";
import OrdersPage from "./pages/OrdersPage.jsx";
import ProfilePage from "./pages/ProfilePage.jsx";
import AdminProductsPage from "./pages/AdminProductsPage.jsx";

const VALID_PAGES = new Set([
  "catalog",
  "cart",
  "orders",
  "profile",
  "admin",
  "auth",
]);

function getInitialPage() {
  const hash = window.location.hash.replace(/^#\/?/, "");
  return VALID_PAGES.has(hash) ? hash : "catalog";
}

function AppShell() {
  const [page, setPage] = useState(getInitialPage);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  const navigate = useCallback((nextPage) => {
    const target = VALID_PAGES.has(nextPage) ? nextPage : "catalog";
    setPage(target);
    if (window.location.hash !== `#/${target}`) {
      window.location.hash = `#/${target}`;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace(/^#\/?/, "");
      if (VALID_PAGES.has(hash)) {
        setPage(hash);
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const notify = useCallback((message, type = "info") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ message, type });
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar currentPage={page} onNavigate={navigate} onNotify={notify} />

      <main className="flex-1">
        {page === "catalog" && <CatalogPage onNotify={notify} />}
        {page === "cart" && <CartPage onNavigate={navigate} onNotify={notify} />}
        {page === "orders" && (
          <OrdersPage onNavigate={navigate} onNotify={notify} />
        )}
        {page === "profile" && (
          <ProfilePage onNavigate={navigate} onNotify={notify} />
        )}
        {page === "admin" && (
          <AdminProductsPage onNavigate={navigate} onNotify={notify} />
        )}
        {page === "auth" && (
          <AuthPage
            onSuccess={() => navigate("catalog")}
            onNotify={notify}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-6 text-center text-xs text-slate-400">
        ShopScale Microservices E-Commerce Platform • React + Vite + Tailwind CSS
      </footer>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <AppShell />
      </CartProvider>
    </AuthProvider>
  );
}
