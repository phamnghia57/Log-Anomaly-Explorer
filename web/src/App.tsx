import { Route, Routes } from "react-router-dom";
import { lazy, Suspense } from "react";
import { AnonymousOnly, AuthAvailability, RequireAuth } from "@/components/auth/AuthRoutes";
import { AuthSessionManager } from "@/components/auth/AuthSessionManager";
import { DashboardPage } from "@/pages/DashboardPage";
import { SystemStatusPage } from "@/pages/SystemStatusPage";

const SearchPage = lazy(() => import("@/pages/SearchPage").then((m) => ({ default: m.SearchPage })));
const ClusterDetailPage = lazy(() => import("@/pages/ClusterDetailPage").then((m) => ({ default: m.ClusterDetailPage })));
const LoginPage = lazy(() => import("@/pages/LoginPage").then((m) => ({ default: m.LoginPage })));

export default function App() {
  return (
    <AuthSessionManager>
      <Suspense fallback={<p role="status">Đang tải trang…</p>}>
      <Routes>
        <Route path="/system-status" element={<SystemStatusPage />} />
        <Route element={<AuthAvailability />}>
          <Route path="/login" element={<AnonymousOnly><LoginPage /></AnonymousOnly>} />
          <Route element={<RequireAuth />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/clusters/:id" element={<ClusterDetailPage />} />
          </Route>
        </Route>
      </Routes>
      </Suspense>
    </AuthSessionManager>
  );
}
