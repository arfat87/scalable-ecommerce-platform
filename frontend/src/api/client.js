const ACCESS_TOKEN_KEY = "ecom_access_token";
const REFRESH_TOKEN_KEY = "ecom_refresh_token";
const GUEST_ID_KEY = "ecom_guest_id";

let refreshPromise = null;
let authExpiredHandler = null;

export function setAuthExpiredHandler(handler) {
  authExpiredHandler = handler;
}

export function generateUUID() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getAccessToken() {
  return localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function getRefreshToken() {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setTokens({ accessToken, refreshToken }) {
  if (accessToken) localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

export function clearTokens() {
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

export function getOrCreateGuestId() {
  let guestId = localStorage.getItem(GUEST_ID_KEY);
  if (!guestId) {
    guestId = `guest_${generateUUID()}`;
    localStorage.setItem(GUEST_ID_KEY, guestId);
  }
  return guestId;
}

async function refreshAccessToken() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return null;

  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch("/api/auth/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken }),
        });

        if (!res.ok) {
          clearTokens();
          if (authExpiredHandler) authExpiredHandler();
          return null;
        }

        const data = await res.json();
        if (data?.accessToken) {
          setTokens({ accessToken: data.accessToken });
          return data.accessToken;
        }
        return null;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }

  return refreshPromise;
}

export class ApiError extends Error {
  constructor(message, status, code, data = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function parseResponseBody(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

export async function apiRequest(path, options = {}, _retried = false) {
  const {
    method = "GET",
    body,
    headers = {},
    includeGuestId = false,
    allowStatus = [],
  } = options;

  const finalHeaders = { ...headers };
  if (body !== undefined && !finalHeaders["Content-Type"]) {
    finalHeaders["Content-Type"] = "application/json";
  }

  const token = getAccessToken();
  if (token) {
    finalHeaders["Authorization"] = `Bearer ${token}`;
  } else if (includeGuestId) {
    finalHeaders["X-Guest-Id"] = getOrCreateGuestId();
  }

  const res = await fetch(path, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const isAuthEndpoint =
    path.startsWith("/api/auth/login") ||
    path.startsWith("/api/auth/register") ||
    path.startsWith("/api/auth/refresh");

  if (res.status === 401 && !_retried && !isAuthEndpoint && getRefreshToken()) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return apiRequest(path, options, true);
    }
  }

  const data = await parseResponseBody(res);

  if (!res.ok && !allowStatus.includes(res.status)) {
    const message =
      data?.error?.message ||
      data?.message ||
      `Request failed with status ${res.status}`;
    const code = data?.error?.code || data?.code || "API_ERROR";
    throw new ApiError(message, res.status, code, data);
  }

  return data;
}

export const authApi = {
  register: (payload) =>
    apiRequest("/api/auth/register", { method: "POST", body: payload }),
  login: (payload) =>
    apiRequest("/api/auth/login", { method: "POST", body: payload }),
  logout: (refreshToken) =>
    apiRequest("/api/auth/logout", {
      method: "POST",
      body: { refreshToken },
    }),
  getMe: () => apiRequest("/api/auth/me"),
  updateMe: (payload) =>
    apiRequest("/api/auth/me", { method: "PUT", body: payload }),
  listAddresses: () => apiRequest("/api/auth/addresses"),
  createAddress: (payload) =>
    apiRequest("/api/auth/addresses", { method: "POST", body: payload }),
  updateAddress: (id, payload) =>
    apiRequest(`/api/auth/addresses/${id}`, { method: "PUT", body: payload }),
  deleteAddress: (id) =>
    apiRequest(`/api/auth/addresses/${id}`, { method: "DELETE" }),
};

export const productsApi = {
  list: (params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        query.set(key, String(value));
      }
    });
    const qs = query.toString();
    return apiRequest(`/api/products${qs ? `?${qs}` : ""}`);
  },
  getById: (id) => apiRequest(`/api/products/${id}`),
  create: (payload) =>
    apiRequest("/api/products", { method: "POST", body: payload }),
  update: (id, payload) =>
    apiRequest(`/api/products/${id}`, { method: "PUT", body: payload }),
  remove: (id) => apiRequest(`/api/products/${id}`, { method: "DELETE" }),
};

export const cartApi = {
  get: () => apiRequest("/api/cart", { includeGuestId: true }),
  addItem: (item) =>
    apiRequest("/api/cart/items", {
      method: "POST",
      body: item,
      includeGuestId: true,
    }),
  updateItem: (productId, quantity) =>
    apiRequest(`/api/cart/items/${encodeURIComponent(productId)}`, {
      method: "PUT",
      body: { quantity },
      includeGuestId: true,
    }),
  removeItem: (productId) =>
    apiRequest(`/api/cart/items/${encodeURIComponent(productId)}`, {
      method: "DELETE",
      includeGuestId: true,
    }),
  clear: () =>
    apiRequest("/api/cart", { method: "DELETE", includeGuestId: true }),
};

export const ordersApi = {
  create: (items) =>
    apiRequest("/api/orders", { method: "POST", body: { items } }),
  list: () => apiRequest("/api/orders"),
  getById: (id) => apiRequest(`/api/orders/${id}`),
};

export const paymentsApi = {
  pay: ({ orderId, amount, simulateFailure = false }, idempotencyKey) =>
    apiRequest("/api/payments/pay", {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey || generateUUID(),
      },
      body: { orderId, amount, simulateFailure },
      allowStatus: [402],
    }),
  getByOrderId: (orderId) => apiRequest(`/api/payments/${orderId}`),
};
