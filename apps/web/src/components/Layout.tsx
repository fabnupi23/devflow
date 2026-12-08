import { NavLink, Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth/useAuth";
import { Avatar, Spinner } from "./ui";

/** Shell for signed-in pages; redirects anonymous visitors to the login page. */
export function Layout() {
  const { state, logout } = useAuth();
  const location = useLocation();

  if (state.status === "loading") return <Spinner label="Restoring your session…" />;
  if (state.status === "signed-out") {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return (
    <div className="shell">
      <header className="topbar">
        <NavLink to="/" className="brand" aria-label="DevFlow home">
          <img src="/favicon.svg" alt="" width={26} height={26} />
          DevFlow
        </NavLink>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Dashboard
          </NavLink>
          <NavLink to="/projects">Projects</NavLink>
        </nav>
        <div className="topbar-user">
          <Avatar person={state.user} size={28} />
          <span className="topbar-name">{state.user.name}</span>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
