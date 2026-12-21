import React, { useState, useEffect, useCallback } from "react";
import { User, MapPin, Plus, Trash2, Star, Save } from "lucide-react";
import { authApi } from "../api/client.js";
import { useAuth } from "../context/AuthContext.jsx";

const EMPTY_ADDRESS = {
  label: "Home",
  line1: "",
  line2: "",
  city: "",
  state: "",
  postal_code: "",
  country: "India",
  is_default: false,
};

export default function ProfilePage({ onNavigate, onNotify }) {
  const { user, isAuthenticated, refreshProfile } = useAuth();

  const [profileForm, setProfileForm] = useState({ name: "", phone: "" });
  const [savingProfile, setSavingProfile] = useState(false);

  const [addresses, setAddresses] = useState([]);
  const [loadingAddr, setLoadingAddr] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addrForm, setAddrForm] = useState(EMPTY_ADDRESS);
  const [savingAddr, setSavingAddr] = useState(false);

  useEffect(() => {
    if (user) {
      setProfileForm({
        name: user.name || "",
        phone: user.phone || "",
      });
    }
  }, [user]);

  const loadAddresses = useCallback(async () => {
    if (!isAuthenticated) {
      setLoadingAddr(false);
      return;
    }
    setLoadingAddr(true);
    try {
      const data = await authApi.listAddresses();
      const list = Array.isArray(data) ? data : data?.addresses || [];
      setAddresses(list);
    } catch (err) {
      onNotify?.(err.message || "Failed to load addresses", "error");
    } finally {
      setLoadingAddr(false);
    }
  }, [isAuthenticated, onNotify]);

  useEffect(() => {
    loadAddresses();
  }, [loadAddresses]);

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <User className="mx-auto h-12 w-12 text-slate-300" />
        <h2 className="mt-3 text-xl font-bold text-slate-900">
          Sign in to manage your profile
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

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await authApi.updateMe({
        name: profileForm.name.trim(),
        phone: profileForm.phone.trim(),
      });
      await refreshProfile();
      onNotify?.("Profile updated successfully", "success");
    } catch (err) {
      onNotify?.(err.message || "Failed to update profile", "error");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateAddress = async (e) => {
    e.preventDefault();
    setSavingAddr(true);
    try {
      await authApi.createAddress(addrForm);
      setAddrForm(EMPTY_ADDRESS);
      setShowAddForm(false);
      await loadAddresses();
      onNotify?.("Shipping address added", "success");
    } catch (err) {
      onNotify?.(err.message || "Failed to add address", "error");
    } finally {
      setSavingAddr(false);
    }
  };

  const handleSetDefault = async (addr) => {
    try {
      await authApi.updateAddress(addr.id, { ...addr, is_default: true });
      await loadAddresses();
      onNotify?.("Default shipping address updated", "success");
    } catch (err) {
      onNotify?.(err.message || "Failed to set default address", "error");
    }
  };

  const handleDeleteAddress = async (id) => {
    try {
      await authApi.deleteAddress(id);
      await loadAddresses();
      onNotify?.("Address deleted", "info");
    } catch (err) {
      onNotify?.(err.message || "Failed to delete address", "error");
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Profile & Address Book
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Update your contact information and manage shipping addresses.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        {/* Profile Form */}
        <div className="lg:col-span-1">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <User className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Account Details
                </h2>
                <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  {user?.role}
                </span>
              </div>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">
                  Email (read-only)
                </label>
                <input
                  type="email"
                  disabled
                  value={user?.email || ""}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-name"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Full Name
                </label>
                <input
                  id="profile-name"
                  type="text"
                  required
                  value={profileForm.name}
                  onChange={(e) =>
                    setProfileForm((p) => ({ ...p, name: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-phone"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Phone Number
                </label>
                <input
                  id="profile-phone"
                  type="tel"
                  value={profileForm.phone}
                  onChange={(e) =>
                    setProfileForm((p) => ({ ...p, phone: e.target.value }))
                  }
                  placeholder="+91 98765 43210"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {savingProfile ? "Saving..." : "Save Profile"}
              </button>
            </form>
          </div>
        </div>

        {/* Addresses */}
        <div className="lg:col-span-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="h-5 w-5 text-brand-600" />
                <h2 className="text-base font-bold text-slate-900">
                  Shipping Addresses
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm((s) => !s)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
              >
                <Plus className="h-4 w-4" />
                {showAddForm ? "Cancel" : "Add Address"}
              </button>
            </div>

            {showAddForm && (
              <form
                onSubmit={handleCreateAddress}
                className="mb-6 rounded-xl border border-slate-200 bg-slate-50 p-4"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Label
                    </label>
                    <input
                      type="text"
                      value={addrForm.label}
                      onChange={(e) =>
                        setAddrForm((a) => ({ ...a, label: e.target.value }))
                      }
                      placeholder="Home / Office"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Country
                    </label>
                    <input
                      type="text"
                      required
                      value={addrForm.country}
                      onChange={(e) =>
                        setAddrForm((a) => ({ ...a, country: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Address Line 1 *
                    </label>
                    <input
                      type="text"
                      required
                      value={addrForm.line1}
                      onChange={(e) =>
                        setAddrForm((a) => ({ ...a, line1: e.target.value }))
                      }
                      placeholder="Street address, building, apartment"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Address Line 2
                    </label>
                    <input
                      type="text"
                      value={addrForm.line2}
                      onChange={(e) =>
                        setAddrForm((a) => ({ ...a, line2: e.target.value }))
                      }
                      placeholder="Landmark (optional)"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      City *
                    </label>
                    <input
                      type="text"
                      required
                      value={addrForm.city}
                      onChange={(e) =>
                        setAddrForm((a) => ({ ...a, city: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      State *
                    </label>
                    <input
                      type="text"
                      required
                      value={addrForm.state}
                      onChange={(e) =>
                        setAddrForm((a) => ({ ...a, state: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Postal Code *
                    </label>
                    <input
                      type="text"
                      required
                      value={addrForm.postal_code}
                      onChange={(e) =>
                        setAddrForm((a) => ({
                          ...a,
                          postal_code: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={addrForm.is_default}
                        onChange={(e) =>
                          setAddrForm((a) => ({
                            ...a,
                            is_default: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-brand-600"
                      />
                      Set as default address
                    </label>
                  </div>
                </div>

                <div className="mt-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={savingAddr}
                    className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                  >
                    {savingAddr ? "Saving..." : "Save Address"}
                  </button>
                </div>
              </form>
            )}

            {loadingAddr ? (
              <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
            ) : addresses.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">
                No shipping addresses saved yet. Click &ldquo;Add Address&rdquo;
                above to add one.
              </div>
            ) : (
              <div className="space-y-3">
                {addresses.map((addr) => (
                  <div
                    key={addr.id}
                    className={`flex items-start justify-between gap-4 rounded-xl border p-4 ${
                      addr.is_default
                        ? "border-brand-500 bg-brand-50/30"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="text-sm">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {addr.label || "Address"}
                        </span>
                        {addr.is_default && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                            <Star className="h-3 w-3 fill-brand-600" />
                            Default
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-slate-700">
                        {addr.line1}
                        {addr.line2 ? `, ${addr.line2}` : ""}
                      </p>
                      <p className="text-slate-500">
                        {addr.city}, {addr.state} {addr.postal_code},{" "}
                        {addr.country}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {!addr.is_default && (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(addr)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                        >
                          Set Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteAddress(addr.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        aria-label="Delete address"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
