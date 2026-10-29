"use client";

import { useState, useTransition } from "react";
import { useReadOnly } from "@/components/read-only";
import { toast } from "sonner";
import {
  createUserAction,
  resetPasswordAction,
  setUserActiveAction,
  setUserRoleAction,
  deleteUserAction,
} from "@/server/users/actions";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/delete-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ROLE_LABELS_HU, ROLES, type Role } from "@/lib/roles";
import { hu } from "@/lib/hu";

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
};

export function UsersSection({ users }: { users: UserRow[] }) {
  const readOnly = useReadOnly();
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [pending, startTransition] = useTransition();

  function handleCreate(formData: FormData) {
    startTransition(async () => {
      const result = await createUserAction(formData);
      if (result.ok) {
        toast.success("Felhasználó létrehozva.");
        setCreateOpen(false);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleReset(formData: FormData) {
    startTransition(async () => {
      const result = await resetPasswordAction(formData);
      if (result.ok) {
        toast.success("Jelszó visszaállítva.");
        setResetTarget(null);
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleRoleChange(userId: string, role: Role) {
    startTransition(async () => {
      const result = await setUserRoleAction(userId, role);
      if (result.ok) toast.success("Szerepkör frissítve.");
      else toast.error(result.error);
    });
  }

  function handleActiveToggle(userId: string, active: boolean) {
    startTransition(async () => {
      const result = await setUserActiveAction(userId, active);
      if (result.ok) toast.success(active ? "Fiók aktiválva." : "Fiók letiltva.");
      else toast.error(result.error);
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Felhasználók</CardTitle>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger render={<Button size="sm">Új felhasználó</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Új felhasználó létrehozása</DialogTitle>
            </DialogHeader>
            <form action={handleCreate} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="name">{hu.common.name}</Label>
                <Input id="name" name="name" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">{hu.auth.email}</Label>
                <Input id="email" name="email" type="email" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="role">Szerepkör</Label>
                <Select
                  name="role"
                  items={Object.fromEntries(ROLES.map((r) => [r, ROLE_LABELS_HU[r]]))}
                  defaultValue="viewer"
                >
                  <SelectTrigger id="role" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => (
                      <SelectItem key={r} value={r}>
                        {ROLE_LABELS_HU[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">{hu.auth.password}</Label>
                <Input id="password" name="password" type="password" minLength={8} required />
              </div>
              <DialogFooter>
                <Button type="submit" disabled={pending}>
                  {hu.common.create}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.common.name}</TableHead>
              <TableHead>{hu.auth.email}</TableHead>
              <TableHead>Szerepkör</TableHead>
              <TableHead>{hu.common.active}</TableHead>
              <TableHead className="text-right">{hu.common.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => (
              <TableRow key={u.id}>
                <TableCell className="font-medium">{u.name}</TableCell>
                <TableCell>{u.email}</TableCell>
                <TableCell>
                  <Select
                    items={Object.fromEntries(ROLES.map((r) => [r, ROLE_LABELS_HU[r]]))}
                    defaultValue={u.role}
                    disabled={readOnly}
                    onValueChange={(value: string | null) => value && handleRoleChange(u.id, value as Role)}
                  >
                    <SelectTrigger className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABELS_HU[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Switch
                    checked={u.active}
                    onCheckedChange={(checked) => handleActiveToggle(u.id, checked)}
                  />
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="outline" size="sm" onClick={() => setResetTarget(u)}>
                    Jelszó visszaállítása
                  </Button>
                  <DeleteButton
                    title={`${u.name} felhasználó`}
                    description="Csak olyan fiók törölhető, amely még semmit nem rögzített — különben a napló bejegyzései gazdátlanná válnának. Helyette deaktiválja."
                    onDelete={() => deleteUserAction(u.id)}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={resetTarget !== null} onOpenChange={(open) => !open && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Jelszó visszaállítása — {resetTarget?.name}</DialogTitle>
          </DialogHeader>
          <form action={handleReset} className="space-y-4">
            <input type="hidden" name="userId" value={resetTarget?.id} />
            <div className="space-y-2">
              <Label htmlFor="new-password">Új jelszó</Label>
              <Input id="new-password" name="password" type="password" minLength={8} required />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {hu.common.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
