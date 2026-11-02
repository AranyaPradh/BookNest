
import {
  createContext,
  useEffect,
  useState,
  useCallback,
} from "react";

import {
  loginApi,
  refreshApi,
  logoutApi,
  getMeApi,
} from "../api/auth.api";

import { setAccessToken } from "../api/axios";

export const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const restoreSession = useCallback(async () => {
    try {
      const response = await refreshApi();
      const token = response.data?.accessToken;

      if (!token) {
        throw new Error("Missing access token");
      }

      setAccessToken(token);

      const me = await getMeApi();
      setUser(me.data);
    } catch {
      setAccessToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  const login = async (email, password) => {
    const response = await loginApi(email, password);
    const token = response.data?.accessToken;

    if (!token) {
      throw new Error("Login response missing access token");
    }

    setAccessToken(token);

    try {
      const me = await getMeApi();

      if (me.data?.role !== "admin") {
        await logoutApi();
        throw new Error("Only admin users can access this panel");
      }

      setUser(me.data);
      return me.data;
    } catch (error) {
      setAccessToken(null);
      setUser(null);
      throw error;
    }
  };

  const logout = async () => {
    try {
      await logoutApi();
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        logout,
        isAuthenticated: Boolean(user),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
