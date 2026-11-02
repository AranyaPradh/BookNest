
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import {
  Building2,
  Clock3,
  CheckCircle2,
  XCircle,
  ArrowRight,
  RefreshCw,
  LayoutDashboard,
} from "lucide-react";

import { getProvidersApi } from "../../api/admin.api";

const initialStats = {
  total: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
};

export default function Dashboard() {
  const [stats, setStats] = useState(initialStats);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Fetch statistics from backend
  const fetchDashboardStats = async () => {
    try {
      setLoading(true);
      setError("");

      const [all, pending, approved, rejected] =
        await Promise.all([
          getProvidersApi({ page: 1, limit: 1 }),

          getProvidersApi({
            status: "pending",
            page: 1,
            limit: 1,
          }),

          getProvidersApi({
            status: "approved",
            page: 1,
            limit: 1,
          }),

          getProvidersApi({
            status: "rejected",
            page: 1,
            limit: 1,
          }),
        ]);

      setStats({
        total: all.data.pagination.total,
        pending: pending.data.pagination.total,
        approved: approved.data.pagination.total,
        rejected: rejected.data.pagination.total,
      });
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Failed to load dashboard statistics"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardStats();
  }, []);

  const statCards = [
    {
      label: "Total Providers",
      value: stats.total,
      icon: Building2,
      iconStyle: "bg-blue-100 text-blue-600",
    },
    {
      label: "Pending Applications",
      value: stats.pending,
      icon: Clock3,
      iconStyle: "bg-yellow-100 text-yellow-600",
    },
    {
      label: "Approved Providers",
      value: stats.approved,
      icon: CheckCircle2,
      iconStyle: "bg-green-100 text-green-600",
    },
    {
      label: "Rejected Applications",
      value: stats.rejected,
      icon: XCircle,
      iconStyle: "bg-red-100 text-red-600",
    },
  ];

  return (
    <div className="space-y-8">
      {/* Page heading */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <LayoutDashboard
              size={28}
              className="text-blue-600"
            />

            <h1 className="text-3xl font-bold text-slate-900">
              Admin Dashboard
            </h1>
          </div>

          <p className="text-slate-600">
            Welcome to the BookNest Admin Panel.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchDashboardStats}
          disabled={loading}
          className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw
            size={18}
            className={loading ? "animate-spin" : ""}
          />
          Refresh
        </button>
      </div>

      {/* Error message */}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700"
        >
          {error}
        </div>
      )}

      {/* Statistics cards */}
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map((card) => {
          const Icon = card.icon;

          return (
            <div
              key={card.label}
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-600">
                  {card.label}
                </p>

                <div
                  className={`rounded-lg p-3 ${card.iconStyle}`}
                >
                  <Icon size={22} />
                </div>
              </div>

              <p className="mt-4 text-3xl font-bold text-slate-900">
                {loading ? "..." : error ? "—" : card.value}
              </p>
            </div>
          );
        })}
      </div>

      {/* Provider management shortcut */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Provider Management
            </h2>

            <p className="mt-2 text-sm text-slate-600">
              Review new provider applications and manage
              approval requests.
            </p>

            {!loading && !error && stats.pending > 0 && (
              <p className="mt-3 text-sm font-medium text-amber-700">
                {stats.pending} application(s) waiting
                for review.
              </p>
            )}
          </div>

          <Link
            to="/admin/providers"
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700"
          >
            Manage Providers
            <ArrowRight size={18} />
          </Link>
        </div>
      </div>
    </div>
  );
}
