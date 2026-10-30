"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { removePushSubscriptionAction, savePushSubscriptionAction, sendTestPushAction } from "@/server/push/actions";

type State =
  | "checking"
  | "server-off" // no VAPID keys here (staging / local)
  | "install-first" // iPhone Safari: push only works in the home-screen app
  | "unsupported"
  | "denied"
  | "off"
  | "on";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function detect(publicKey: string | null): Promise<{ state: State; sub: PushSubscription | null }> {
  if (!publicKey) return { state: "server-off", sub: null };
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { state: ios && !standalone ? "install-first" : "unsupported", sub: null };
  }
  if (Notification.permission === "denied") return { state: "denied", sub: null };
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const sub = await reg.pushManager.getSubscription();
  return { state: sub ? "on" : "off", sub };
}

/**
 * Turns alert notifications on for this phone (the installed app). The
 * "went dark", "back online" and theft alerts then arrive as push
 * notifications as well as e-mail.
 */
export function PushCard({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<State>("checking");
  const [sub, setSub] = useState<PushSubscription | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let alive = true;
    detect(publicKey)
      .then((r) => {
        if (!alive) return;
        setState(r.state);
        setSub(r.sub);
      })
      .catch(() => alive && setState("unsupported"));
    return () => {
      alive = false;
    };
  }, [publicKey]);

  function turnOn() {
    startTransition(async () => {
      // Must run straight from the tap: iOS only shows the permission prompt for a user gesture.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const created = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey!),
      });
      const result = await savePushSubscriptionAction(JSON.parse(JSON.stringify(created)));
      if (!result.ok) {
        await created.unsubscribe();
        toast.error(result.error);
        return;
      }
      setSub(created);
      setState("on");
      toast.success("Értesítések bekapcsolva ezen a telefonon.");
    });
  }

  function turnOff() {
    startTransition(async () => {
      if (sub) {
        await removePushSubscriptionAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setSub(null);
      setState("off");
    });
  }

  function test() {
    startTransition(async () => {
      const r = await sendTestPushAction();
      if (r.ok) toast.success("Teszt értesítés elküldve.");
      else toast.error(r.error);
    });
  }

  if (state === "checking" || state === "server-off" || state === "unsupported") return null;

  return (
    <Card>
      <CardContent className="space-y-2 py-3 text-sm">
        {state === "install-first" && (
          <p>
            <strong>Értesítésekhez telepítsd az appot:</strong> Safari → Megosztás gomb → „Főképernyőhöz adás”, majd nyisd meg
            a Receptor ikonról.
          </p>
        )}
        {state === "denied" && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <BellOff className="size-4" /> Az értesítések tiltva vannak — iPhone Beállítások → Értesítések → Receptor.
          </p>
        )}
        {state === "off" && (
          <div className="flex items-center justify-between gap-3">
            <p>Riasztások (kiesés, lopásgyanú) értesítésként erre a telefonra.</p>
            <Button readOnlySafe size="sm" disabled={pending} onClick={turnOn}>
              <Bell className="size-4" />
              Bekapcsolás
            </Button>
          </div>
        )}
        {state === "on" && (
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2">
              <Bell className="size-4 text-emerald-600" /> Értesítések bekapcsolva.
            </p>
            <div className="flex gap-2">
              <Button readOnlySafe size="sm" variant="outline" disabled={pending} onClick={test}>
                Teszt
              </Button>
              <Button readOnlySafe size="sm" variant="ghost" disabled={pending} onClick={turnOff}>
                Kikapcsolás
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
