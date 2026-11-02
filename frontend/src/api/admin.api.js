
import api from "./axios";

// Fetch provider applications
export const getProvidersApi = async (params = {}) => {
  const response = await api.get("/admin/providers", {
    params,
  });

  return response.data;
};

// Approve provider application
export const approveProviderApi = async (providerId) => {
  const response = await api.patch(
    `/admin/providers/${providerId}/approve`
  );

  return response.data;
};

// Reject provider application
export const rejectProviderApi = async (providerId) => {
  const response = await api.patch(
    `/admin/providers/${providerId}/reject`
  );

  return response.data;
};
