import { ChevronDown, KeyRound, LogIn, LogOut, ShieldUser, UserRoundPen } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { getSession, logoutSession } from "@/lib/auth";
import { ApiError, updateProfile } from "@/lib/api";
import { profileKey, useProfile } from "@/lib/queries";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthSession } from "@/hooks/use-auth-session";
import { safeReturnTo } from "@/lib/auth-navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PasswordDialog } from "./PasswordDialog";

export function AdminMenu() {
  const session = useAuthSession();
  const { data: profile, isError, refetch } = useProfile(session?.session_id);
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await logoutSession();
      queryClient.clear();
      navigate("/login", { replace: true });
    } catch {
      setError("Chưa xác nhận đăng xuất. Vui lòng thử lại.");
    } finally { setPending(false); }
  }

  async function saveProfile(form: HTMLFormElement) {
    if (!session || pending) return;
    const name = String(new FormData(form).get("display_name") ?? "").trim();
    setPending(true);
    setSaveError("");
    try {
      const result = await updateProfile(name);
      const queryKey = profileKey(session.session_id);
      await queryClient.cancelQueries({ queryKey });
      if (getSession()?.session_id !== session.session_id) return;
      queryClient.setQueryData(queryKey, result);
      setEditing(false);
      toast.success("Đã lưu tên hiển thị.");
    } catch (err) {
      setSaveError(err instanceof ApiError && err.status === 422
        ? "Tên hiển thị chứa ký tự không hợp lệ." : "Không lưu được tên. Vui lòng thử lại.");
    } finally { setPending(false); }
  }

  if (!session) {
    return <Button asChild variant="outline" size="sm">
      <Link to="/login" state={{ from: safeReturnTo(`${location.pathname}${location.search}${location.hash}`) }}>
        <LogIn aria-hidden="true" /> Đăng nhập
      </Link>
    </Button>;
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="outline" size="sm" aria-label="Menu quản trị" title={profile?.display_name}>
            <ShieldUser aria-hidden="true" />
            <bdi className="max-w-[22vw] truncate sm:max-w-40">{profile?.display_name || "Tài khoản"}</bdi>
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60 max-w-[calc(100vw-1rem)]">
          <DropdownMenuLabel className="wrap-anywhere">
            {profile?.username ? <>
              <bdi className="block font-medium text-foreground">{profile.display_name}</bdi>
              <span className="text-xs text-muted-foreground">@{profile.username} · Quản trị viên</span>
            </> : "Tài khoản admin"}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {isError && <DropdownMenuItem onSelect={(event) => { event.preventDefault(); void refetch(); }}>
            Tải lại hồ sơ
          </DropdownMenuItem>}
          <DropdownMenuItem disabled={!profile?.username || pending} onSelect={() => { setSaveError(""); setEditing(true); }}>
            <UserRoundPen /> Chỉnh sửa hồ sơ
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pending} onSelect={() => setPasswordOpen(true)}>
            <KeyRound /> Đổi mật khẩu
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={pending} onSelect={(event) => { event.preventDefault(); void logout(); }}>
            <LogOut aria-hidden="true" /> {pending ? "Đang đăng xuất..." : "Đăng xuất"}
          </DropdownMenuItem>
          {error && <p role="alert" className="max-w-64 px-2 py-1 text-sm text-destructive">{error}</p>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={editing} onOpenChange={(open) => { if (!pending) setEditing(open); }}>
        <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
          <DialogHeader>
            <DialogTitle>Chỉnh sửa hồ sơ</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              Để trống để dùng tên đăng nhập @{profile?.username}. Tin nhắn cũ vẫn giữ tên lúc gửi.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void saveProfile(event.currentTarget); }}>
            <div className="grid gap-2">
              <Label htmlFor="display-name">Tên hiển thị</Label>
              <Input id="display-name" name="display_name" autoComplete="nickname" maxLength={64}
                defaultValue={profile?.display_name} disabled={pending} />
            </div>
            {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setEditing(false)}>Hủy</Button>
              <Button disabled={pending}>{pending ? "Đang lưu…" : "Lưu thay đổi"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {passwordOpen && <PasswordDialog username={profile?.username} onClose={() => setPasswordOpen(false)}
        restoreFocus={() => trigger.current?.focus()} />}
    </>
  );
}
