"use client";

import { useState, useTransition } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { Fingerprint } from "lucide-react";
import {
  passkeyLoginOptionsAction,
  passkeyLoginVerifyAction,
  verifyCodeLoginAction,
} from "@/server/auth/two-factor-actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SecondStepForm({ hasPasskey, hasTotp }: { hasPasskey: boolean; hasTotp: boolean }) {
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // A successful action redirects (the session is created server-side); only failures return here.
  const passkey = () =>
    start(async () => {
      setError(null);
      const opts = await passkeyLoginOptionsAction();
      if (!opts.ok) return setError(opts.error);
      let response;
      try {
        response = await startAuthentication({ optionsJSON: opts.options as PublicKeyCredentialRequestOptionsJSON });
      } catch {
        return setError("A Touch ID megszakadt. Próbálja újra, vagy írja be a kódot.");
      }
      const r = await passkeyLoginVerifyAction(response, trust);
      if (r && !r.ok) setError(r.error);
    });

  const submitCode = () =>
    start(async () => {
      setError(null);
      const r = await verifyCodeLoginAction(code, trust);
      if (r && !r.ok) setError(r.error);
    });

  return (
    <Card>
      <CardContent className="space-y-5 pt-6">
        {hasPasskey && (
          <Button className="h-12 w-full text-base" disabled={pending} onClick={passkey}>
            <Fingerprint className="size-5" />
            Belépés Touch ID-val (passkey)
          </Button>
        )}
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            submitCode();
          }}
        >
          <Label htmlFor="code">
            {hasPasskey ? "Vagy: " : ""}
            {hasTotp ? "kód a hitelesítő alkalmazásból (vagy tartalékkód)" : "tartalékkód"}
          </Label>
          <Input
            id="code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode={hasTotp ? "numeric" : "text"}
            autoComplete="one-time-code"
            placeholder={hasTotp ? "123456 vagy tartalékkód" : "abcd-efgh"}
            autoFocus={!hasPasskey}
          />
          <Button type="submit" variant="outline" className="w-full" disabled={pending || code.trim().length < 6}>
            Belépés kóddal
          </Button>
        </form>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          Ezt a gépet 30 napig megjegyzem (utána csak jelszó kell)
        </label>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
