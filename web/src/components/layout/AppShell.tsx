import type { ReactNode } from "react";
import { AppSidebar } from "./AppSidebar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { AdminMenu } from "@/components/auth/AdminMenu";
import { ThemeMenu } from "./ThemeMenu";

export function AppShell({ title, children, pageScroll = false }: {
  title: ReactNode;
  children: ReactNode;
  pageScroll?: boolean;
}) {
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="ambient-background">
        <header className={`flex h-14 shrink-0 items-center gap-2 border-b px-4 ${pageScroll ? "sticky top-0 z-20 bg-background" : ""}`}>
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <h1 className="min-w-0 truncate text-sm font-medium text-foreground">{title}</h1>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ThemeMenu />
            <AdminMenu />
          </div>
        </header>
        <div className={`min-w-0 flex-1 p-4 sm:p-6 ${pageScroll ? "" : "overflow-auto"}`}>{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
