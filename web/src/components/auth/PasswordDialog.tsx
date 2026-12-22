import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { changePassword, PasswordChangedError } from "@/lib/auth";
import { ApiError } from "@/lib/api-base";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PasswordDialog({ username, onClose, restoreFocus }: {
  username?: string; onClose: () => void; restoreFocus: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const current = String(data.get("current"));
    const next = String(data.get("next"));
    if (next !== data.get("confirm")) return setError("Mật khẩu xác nhận không khớp.");
    if (next === current) return setError("Vui lòng chọn mật khẩu khác mật khẩu hiện tại.");
    if (!next.trim() || [...next].length < 15 || [...next].length > 128) {
      return setError("Mật khẩu mới cần từ 15 đến 128 ký tự.");
    }
    setError("");
    setPending(true);
    try {
      await changePassword(current, next);
      toast.success("Đã đổi mật khẩu và đăng xuất các phiên khác.");
      onClose();
    } catch (err) {
      if (err instanceof PasswordChangedError) toast.error(err.message, { duration: 10_000 });
      else setError(err instanceof ApiError ? err.message : "Không thể xác nhận đổi mật khẩu. Vui lòng tải lại trang.");
    } finally { setPending(false); }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!pending}
        onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(); }}>
        <DialogHeader>
          <DialogTitle>Đổi mật khẩu</DialogTitle>
          <DialogDescription>
            Bạn vẫn đăng nhập trên trình duyệt này. Các phiên khác sẽ bị đăng xuất.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <input type="hidden" autoComplete="username" value={username ?? ""} />
          <div className="grid gap-2">
            <Label htmlFor="current-password">Mật khẩu hiện tại</Label>
            <Input id="current-password" name="current" type="password" autoComplete="current-password" required disabled={pending} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-password">Mật khẩu mới</Label>
            <Input id="new-password" name="next" type="password" autoComplete="new-password" required
              disabled={pending} aria-describedby="password-hint" />
            <span id="password-hint" className="text-xs text-muted-foreground">Từ 15 đến 128 ký tự.</span>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="confirm-password">Xác nhận mật khẩu mới</Label>
            <Input id="confirm-password" name="confirm" type="password" autoComplete="new-password" required disabled={pending} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Hủy</Button>
            <Button disabled={pending}>{pending ? "Đang đổi…" : "Đổi mật khẩu"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
