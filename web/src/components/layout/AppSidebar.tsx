import { BookOpen, Activity, LayoutDashboard, Search, HeartPulse } from "lucide-react";
import { useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { RunbookDialog } from "./RunbookDialog";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/search", label: "Search log", icon: Search, end: false },
  { to: "/system-status", label: "Trạng thái hệ thống", icon: HeartPulse, end: false },
];

export function AppSidebar() {
  const [runbookOpen, setRunbookOpen] = useState(false);
  const runbookOpener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Sidebar collapsible="icon">
        <SidebarHeader className="group-data-[collapsible=icon]:px-0">
          <div className="flex items-center gap-2 px-2 py-1.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:px-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Activity className="h-4 w-4" />
            </span>
            <div className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
              <p className="truncate text-sm font-semibold">Log Anomaly Explorer</p>
              <p className="truncate text-xs text-muted-foreground">AI-06 · SE2026-T04</p>
            </div>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Điều hướng</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_ITEMS.map((item) => (
                  <SidebarMenuItem key={item.to}>
                    <NavLink to={item.to} end={item.end}>
                      {({ isActive }) => (
                        <SidebarMenuButton isActive={isActive} tooltip={item.label}>
                          <item.icon />
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                      )}
                    </NavLink>
                  </SidebarMenuItem>
                ))}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    type="button"
                    aria-haspopup="dialog"
                    tooltip="Runbook/Docs"
                    onClick={(event) => {
                      runbookOpener.current = event.currentTarget;
                      setRunbookOpen(true);
                    }}
                  >
                    <BookOpen />
                    <span>Runbook/Docs</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <RunbookDialog open={runbookOpen} onOpenChange={setRunbookOpen}
        restoreFocus={() => runbookOpener.current?.focus({ preventScroll: true })} />
    </>
  );
}
