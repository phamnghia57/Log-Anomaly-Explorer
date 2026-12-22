import type { ReactNode } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useGlobalShortcuts } from "@/hooks/use-global-shortcuts";
import { AppSidebar } from "./AppSidebar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { AdminMenu } from "@/components/auth/AdminMenu";
import { AssignmentBell } from "./AssignmentBell";
import { ThemeMenu } from "./ThemeMenu";

function focusSearchOrNavigate(navigate?: (to: string, options?: { state?: { focusSearch?: boolean } }) => void) {
  const input = document.getElementById("q");
  if (input instanceof HTMLInputElement) {
    input.focus();
    input.select();
    return;
  }
  navigate?.("/search", { state: { focusSearch: true } });
}

function RouterSearchShortcut() {
  const navigate = useNavigate();
  useGlobalShortcuts({ onFocusSearch: () => focusSearchOrNavigate(navigate) });
  return null;
}

function LocalSearchShortcut() {
  useGlobalShortcuts({ onFocusSearch: () => focusSearchOrNavigate() });
  return null;
}

export function AppShell({ title, children, pageScroll = false }: {
  title: ReactNode;
  children: ReactNode;
  pageScroll?: boolean;
}) {
  const inRouter = useInRouterContext();
  return (
    <SidebarProvider>
      {inRouter ? <RouterSearchShortcut /> : <LocalSearchShortcut />}
      <AppSidebar />
      <SidebarInset className="ambient-background">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <h1 className="min-w-0 truncate text-sm font-medium text-foreground">{title}</h1>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <AssignmentBell />
            <ThemeMenu />
            <AdminMenu />
          </div>
        </header>
        <div className={`min-w-0 flex-1 p-4 sm:p-6 ${pageScroll ? "" : "overflow-auto"}`}>{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
