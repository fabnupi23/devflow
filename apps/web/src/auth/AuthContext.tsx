import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useApi } from "../api/context";
import type { Session } from "../api/types";
import { AuthContext, type AuthState } from "./useAuth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useApi();
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: "loading", user: null });

  useEffect(() => {
    const unsubscribe = client.onSessionChange((session) => {
      if (session) {
        setState({ status: "signed-in", user: session.user });
      } else {
        setState({ status: "signed-out", user: null });
        // Never show one user's cached data to the next one.
        queryClient.clear();
      }
    });
    // A page load starts without an access token: the refresh cookie restores the session.
    void client.refresh();
    return unsubscribe;
  }, [client, queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      client.setSession(await client.post<Session>("/auth/login", { email, password }));
    },
    [client],
  );

  const register = useCallback(
    async (name: string, email: string, password: string) => {
      client.setSession(await client.post<Session>("/auth/register", { name, email, password }));
    },
    [client],
  );

  const logout = useCallback(() => client.logout(), [client]);

  const value = useMemo(
    () => ({ state, login, register, logout }),
    [state, login, register, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
