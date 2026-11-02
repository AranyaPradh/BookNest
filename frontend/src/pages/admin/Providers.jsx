
import { useEffect, useState, useCallback, useRef } from "react";

import {
  getProvidersApi,
  approveProviderApi,
  rejectProviderApi,
} from "../../api/admin.api";

const statusFilters = [
  { label: "All", value: "all" },
  { label: "Pending", value: "pending" },
  { label: "Approved", value: "approved" },
  { label: "Rejected", value: "rejected" },
];

const PAGE_LIMIT = 10;

const statusStyles = {
  pending: "bg-yellow-100 text-yellow-800",
  approved: "bg-green-100 text-green-700",
  rejected: "bg-red-100 text-red-700",
  suspended: "bg-slate-200 text-slate-700",
};

export default function Providers() {
  const [providers, setProviders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);

  const [pagination, setPagination] = useState({
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  });

  const [processingId, setProcessingId] = useState(null);
  const [selectedAction, setSelectedAction] = useState(null);

  // Prevent older responses from replacing newer data
  const requestIdRef = useRef(0);

  const fetchProviders = useCallback(async () => {
    const requestId = ++requestIdRef.current;

    try {
      setLoading(true);
      setError("");

      const params = {
        page,
        limit: PAGE_LIMIT,
      };

      if (statusFilter !== "all") {
        params.status = statusFilter;
      }

      const response = await getProvidersApi(params);

      if (requestId !== requestIdRef.current) return;

      const data = response.data;

      setProviders(data.providers ?? []);

      setPagination(
        data.pagination ?? {
          page,
          limit: PAGE_LIMIT,
          total: 0,
          totalPages: 0,
        }
      );
    } catch (err) {
      if (requestId !== requestIdRef.current) return;

      setProviders([]);
      setError(
        err.response?.data?.message ||
          "Failed to fetch provider applications"
      );
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [page, statusFilter]);

  useEffect(() => {
    fetchProviders();

    return () => {
      requestIdRef.current += 1;
    };
  }, [fetchProviders]);

  // Change status filter and return to page 1
  const handleFilterChange = (status) => {
    if (status === statusFilter) return;

    setStatusFilter(status);
    setPage(1);
    setSuccess("");
    setError("");
    setProviders([]);
    setSelectedAction(null);
  };

  // Navigate through pages
  const handlePageChange = (newPage) => {
    if (
      loading ||
      newPage < 1 ||
      newPage > pagination.totalPages ||
      newPage === page
    ) {
      return;
    }

    setPage(newPage);
    setSuccess("");
  };

  // Open confirmation modal
  const openConfirmation = (provider, action) => {
    if (processingId !== null) return;

    setError("");
    setSuccess("");

    setSelectedAction({
      providerId: provider.id,
      businessName: provider.business_name,
      action,
    });
  };

  // Close confirmation modal
  const closeConfirmation = () => {
    if (processingId !== null) return;
    setSelectedAction(null);
  };

  // Approve or reject provider
  const handleAction = async () => {
    if (!selectedAction || processingId !== null) return;

    const { providerId, businessName, action } = selectedAction;

    try {
      setProcessingId(providerId);
      setError("");
      setSuccess("");

      if (action === "approve") {
        await approveProviderApi(providerId);
      } else {
        await rejectProviderApi(providerId);
      }

      setSelectedAction(null);

      setSuccess(
        `${businessName} ${
          action === "approve" ? "approved" : "rejected"
        } successfully.`
      );

      // Refresh the currently selected page
      await fetchProviders();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Failed to update provider application"
      );
      setSelectedAction(null);
    } finally {
      setProcessingId(null);
    }
  };

  const startRecord =
    pagination.total === 0
      ? 0
      : (pagination.page - 1) * pagination.limit + 1;

  const endRecord = Math.min(
    pagination.page * pagination.limit,
    pagination.total
  );

  return (
    <div>
      {/* Page heading */}
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-slate-900">
          Provider Management
        </h1>

        <p className="mt-2 text-slate-600">
          Review and manage provider applications.
        </p>
      </div>

      {/* Status filters */}
      <div className="mb-6 flex flex-wrap gap-3">
        {statusFilters.map((filter) => (
          <button
            key={filter.value}
            type="button"
            aria-pressed={statusFilter === filter.value}
            onClick={() => handleFilterChange(filter.value)}
            disabled={processingId !== null}
            className={`rounded-lg px-5 py-2 text-sm font-medium transition disabled:opacity-50 ${
              statusFilter === filter.value
                ? "bg-blue-600 text-white"
                : "bg-white text-slate-600 hover:bg-slate-100"
            }`}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {/* Error message */}
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700"
        >
          {error}
        </div>
      )}

      {/* Success message */}
      {success && (
        <div
          role="status"
          className="mb-4 rounded-lg border border-green-200 bg-green-50 p-4 text-green-700"
        >
          {success}
        </div>
      )}

      {/* Provider table */}
      {loading ? (
        <div className="rounded-xl bg-white p-6 shadow-sm">
          Loading provider applications...
        </div>
      ) : providers.length === 0 ? (
        <div className="rounded-xl bg-white p-6 shadow-sm">
          No provider applications found.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
          <table className="w-full text-left">
            <thead className="bg-slate-100 text-sm text-slate-700">
              <tr>
                <th className="p-4">Business Name</th>
                <th className="p-4">Phone</th>
                <th className="p-4">Status</th>
                <th className="p-4">Actions</th>
              </tr>
            </thead>

            <tbody>
              {providers.map((provider) => (
                <tr
                  key={provider.id}
                  className="border-t border-slate-200"
                >
                  <td className="p-4 font-medium text-slate-900">
                    {provider.business_name}
                  </td>

                  <td className="p-4 text-slate-600">
                    {provider.phone}
                  </td>

                  <td className="p-4">
                    <span
                      className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold capitalize ${
                        statusStyles[provider.status] ??
                        "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {provider.status}
                    </span>
                  </td>

                  <td className="p-4">
                    {provider.status === "pending" ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={processingId !== null}
                          onClick={() =>
                            openConfirmation(provider, "approve")
                          }
                          className="rounded-lg bg-green-600 px-4 py-2 font-medium text-white hover:bg-green-700 disabled:opacity-50"
                        >
                          Approve
                        </button>

                        <button
                          type="button"
                          disabled={processingId !== null}
                          onClick={() =>
                            openConfirmation(provider, "reject")
                          }
                          className="rounded-lg bg-red-600 px-4 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-sm text-slate-400">
                        Reviewed
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {!loading && !error && pagination.total > 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-white p-4 shadow-sm">
          <p className="text-sm text-slate-600">
            Showing <strong>{startRecord}</strong> to{" "}
            <strong>{endRecord}</strong> of{" "}
            <strong>{pagination.total}</strong> providers
          </p>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={
                page <= 1 || loading || processingId !== null
              }
              onClick={() => handlePageChange(page - 1)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>

            <span className="text-sm font-medium text-slate-700">
              Page {page} of {pagination.totalPages}
            </span>

            <button
              type="button"
              disabled={
                page >= pagination.totalPages ||
                loading ||
                processingId !== null
              }
              onClick={() => handlePageChange(page + 1)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Confirmation modal */}
      {selectedAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-dialog-title"
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl"
          >
            <h2
              id="review-dialog-title"
              className="mb-3 text-xl font-bold text-slate-900"
            >
              Confirm{" "}
              {selectedAction.action === "approve"
                ? "Approval"
                : "Rejection"}
            </h2>

            <p className="mb-6 text-slate-600">
              Are you sure you want to{" "}
              <strong>{selectedAction.action}</strong>{" "}
              <strong>{selectedAction.businessName}</strong>?
            </p>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={processingId !== null}
                onClick={closeConfirmation}
                className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={processingId !== null}
                onClick={handleAction}
                className={`rounded-lg px-4 py-2 font-medium text-white disabled:opacity-50 ${
                  selectedAction.action === "approve"
                    ? "bg-green-600 hover:bg-green-700"
                    : "bg-red-600 hover:bg-red-700"
                }`}
              >
                {processingId !== null
                  ? "Processing..."
                  : selectedAction.action === "approve"
                    ? "Confirm Approval"
                    : "Confirm Rejection"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

