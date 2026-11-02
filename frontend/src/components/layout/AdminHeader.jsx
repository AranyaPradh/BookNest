
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  Menu,
  LogOut,
  UserCircle,
} from "lucide-react";

import useAuth from "../../hooks/useAuth";

export default function AdminHeader({ onMenuClick }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");

  const handleLogout = async () => {
    if (loggingOut) return;

    setLoggingOut(true);
    setError("");

    try {
      await logout();

      navigate("/login", {
        replace: true,
      });
    } catch {
      setError(
        "Logout could not be confirmed. Please sign in again if needed."
      );
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="flex min-h-20 items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">

        {/* Left section */}
        <div className="flex min-w-0 items-center gap-3">

          {/* Mobile menu button */}
          <button
            type="button"
            onClick={onMenuClick}
            aria-label="Open navigation"
            aria-controls="admin-sidebar"
            className="rounded-lg p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
          >
            <Menu size={24} />
          </button>

          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900 sm:text-xl">
              Admin Panel
            </h2>

            <p className="hidden text-sm text-slate-500 sm:block">
              Manage your BookNest platform
            </p>
          </div>
        </div>

        {/* Right section */}
        <div className="flex shrink-0 items-center gap-3 sm:gap-5">

          {/* Admin profile */}
          <div className="hidden items-center gap-3 sm:flex">
            <UserCircle
              size={32}
              className="shrink-0 text-slate-500"
            />

            <div className="hidden min-w-0 xl:block">
              <p className="truncate text-sm font-semibold text-slate-800">
                {user?.name || "Admin"}
              </p>

              <p className="max-w-48 truncate text-xs text-slate-500">
                {user?.email}
              </p>
            </div>
          </div>

          {/* Logout button */}
          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-600 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4"
          >
            <LogOut size={18} />

            <span className="hidden sm:inline">
              {loggingOut ? "Logging out..." : "Logout"}
            </span>
          </button>
        </div>
      </div>

      {/* Logout error */}
      {error && (
        <div
          role="alert"
          className="border-t border-red-100 bg-red-50 px-4 py-2 text-sm text-red-700 sm:px-6 lg:px-8"
        >
          {error}
        </div>
      )}
    </header>
  );
}

