"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { Fingerprint, ShieldCheck } from "lucide-react";
import {
  confirmTotpAction,
  disableTotpAction,
  passkeyRegisterOptionsAction,
  passkeyRegisterVerifyAction,
  regenerateRecoveryCodesAction,
  removePasskeyAction,
  revokeTrustedDeviceAction,
  startTotpSetupAction,
} from "@/server/auth/two-factor-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/dates";

type Props = {
  enforced: boolean;
  totpEnabled: boolean;
  recoveryCodesLeft: number;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  trustedDevices: { id: string; label: string; lastUsedAt: string; expiresAt: string }[];
};

/**
 * Beállítások → Kétlépcsős belépés, for the signed-in admin's own account.
 * Everything happens inside an existing session, so setting it up can never
 * lock the admin out half-way. Enforced only where TWO_FACTOR="on" (production).
 */
export function TwoFactorSection({ enforced, totpEnabled, recoveryCodesLeft, passkeys, trustedDevices }: Props) {
  const [pending, start] = useTransition();
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [name, setName] = useState("MacBook Air (Touch ID)");

  const active = totpEnabled || passkeys.length > 0;

  if (!enforced) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Kétlépcsős belépés</CardTitle>
          <p className="text-sm text-muted-foreground">
            Ezen a szerveren ki van kapcsolva (csak az éles rendszeren működik). Beállítani az élesben lehet.
          </p>
        </CardHeader>
      </Card>
    );
  }

  const addPasskey = () =>
    start(async () => {
      const opts = await passkeyRegisterOptionsAction();
      if (!opts.ok) return void toast.error(opts.error);
      let response;
      try {
        response = await startRegistration({ optionsJSON: opts.options as PublicKeyCredentialCreationOptionsJSON });
      } catch {
        return void toast.error("A Touch ID megszakadt vagy nem támogatott ebben a böngészőben.");
      }
      const r = await passkeyRegisterVerifyAction(response, name);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Passkey hozzáadva.");
      if (r.recoveryCodes) setCodes(r.recoveryCodes);
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-5" />
          Kétlépcsős belépés
          <span className={`text-sm font-normal ${active ? "text-emerald-700" : "text-muted-foreground"}`}>
            {active ? "— bekapcsolva" : "— még nincs beállítva"}
          </span>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Jelszó után Touch ID vagy egy 6 jegyű kód kell. Egy megjegyzett gép 30 napig csak jelszót kér. Ha elveszne
          minden: tartalékkód, végső esetben a szerveren a deploy/reset-admin.sh.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        {codes && (
          <div className="space-y-2 rounded-md border-2 border-amber-400 bg-amber-50 p-4 dark:bg-amber-950/30">
            <p className="font-medium">Tartalékkódok — most mentse el őket (pl. a jelszókezelőbe), többé nem jelennek meg:</p>
            <pre className="grid grid-cols-2 gap-1 font-mono text-sm">{codes.join("\n")}</pre>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => toast.success("Másolva."))}>
                Másolás
              </Button>
              <Button size="sm" onClick={() => setCodes(null)}>
                Elmentettem
              </Button>
            </div>
          </div>
        )}

        <section className="space-y-2">
          <h3 className="flex items-center gap-2 font-medium">
            <Fingerprint className="size-4" /> Touch ID / passkey
          </h3>
          {passkeys.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
              <span>
                {p.name}{" "}
                <span className="text-muted-foreground">
                  · hozzáadva {formatDateTime(p.createdAt)}
                  {p.lastUsedAt ? ` · utoljára ${formatDateTime(p.lastUsedAt)}` : ""}
                </span>
              </span>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => void (await removePasskeyAction(p.id)))}>
                Eltávolítás
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Input className="max-w-64" value={name} onChange={(e) => setName(e.target.value)} />
            <Button disabled={pending} onClick={addPasskey}>
              Hozzáadás ezen a gépen
            </Button>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="font-medium">Hitelesítő alkalmazás (6 jegyű kód)</h3>
          {totpEnabled && !setup ? (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-emerald-700">Bekapcsolva.</span>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => void (await disableTotpAction()))}>
                Kikapcsolás
              </Button>
            </div>
          ) : setup ? (
            <div className="flex flex-wrap items-start gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setup.qr} alt="QR-kód a hitelesítő alkalmazáshoz" className="size-44 rounded border bg-white p-1" />
              <div className="space-y-2 text-sm">
                <p>Olvassa be a QR-kódot (Apple Jelszavak, Google/Microsoft Authenticator, 1Password).</p>
                <p className="text-muted-foreground">
                  Kézi kulcs: <span className="font-mono">{setup.secret}</span>
                </p>
                <div className="flex gap-2">
                  <Input className="w-32" inputMode="numeric" placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} />
                  <Button
                    disabled={pending || code.trim().length !== 6}
                    onClick={() =>
                      start(async () => {
                        const r = await confirmTotpAction(code);
                        if (!r.ok) return void toast.error(r.error);
                        toast.success("Hitelesítő alkalmazás bekapcsolva.");
                        setSetup(null);
                        setCode("");
                        if (r.recoveryCodes) setCodes(r.recoveryCodes);
                      })
                    }
                  >
                    Megerősítés
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await startTotpSetupAction();
                  if (r.ok) setSetup({ qr: r.qr, secret: r.secret });
                })
              }
            >
              Beállítás
            </Button>
          )}
        </section>

        {active && (
          <section className="space-y-2">
            <h3 className="font-medium">Tartalékkódok</h3>
            <div className="flex items-center gap-3 text-sm">
              <span>{recoveryCodesLeft} felhasználatlan</span>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await regenerateRecoveryCodesAction();
                    if (r.ok) setCodes(r.recoveryCodes);
                  })
                }
              >
                Új kódok (a régiek érvénytelenek lesznek)
              </Button>
            </div>
          </section>
        )}

        <section className="space-y-2">
          <h3 className="font-medium">Megjegyzett gépek</h3>
          {trustedDevices.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nincs megjegyzett gép.</p>
          ) : (
            <>
              {trustedDevices.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <span>
                    {t.label}{" "}
                    <span className="text-muted-foreground">
                      · utoljára {formatDateTime(t.lastUsedAt)} · lejár {formatDateTime(t.expiresAt)}
                    </span>
                  </span>
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => void (await revokeTrustedDeviceAction(t.id)))}>
                    Visszavonás
                  </Button>
                </div>
              ))}
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => start(async () => void (await revokeTrustedDeviceAction("all")))}
              >
                Mind visszavonása és kijelentkezés mindenhol
              </Button>
            </>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
