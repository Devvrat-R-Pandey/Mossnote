import { Navigate } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles: Array<"superadmin" | "admin" | "editor">;
}

export const ProtectedRoute = ({ children, allowedRoles }: ProtectedRouteProps) => {
  const user = useAuthStore((s) => s.user);

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(user.role) && !(user.role === "superadmin" && allowedRoles.includes("admin"))) {
    return <Navigate to="/unauthorized" replace />;
  }

  return <>{children}</>;
};
