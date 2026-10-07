"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { updateSettingAction } from "@/server/users/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const FIELDS = [
  { key: "company.name", label: "Cégnév", type: "text" },
  { key: "company.taxId", label: "Adószám", type: "text" },
  { key: "company.address", label: "Székhely", type: "text" },
  { key: "company.email", label: "Értékesítési e-mail (megrendelőn)", type: "text" },
  { key: "company.phone", label: "Telefon (megrendelőn)", type: "text" },
  { key: "finance.defaultVatRate", label: "Alapértelmezett ÁFA-kulcs (%)", type: "number" },
  { key: "szamlazzhu.agentKey", label: "Számlázz.hu Számla Agent kulcs", type: "password" },
  { key: "info.openWeatherApiKey", label: "OpenWeather API-kulcs (infó képernyő: időjárás, levegő)", type: "password" },
  { key: "info.bkkApiKey", label: "BKK FUTÁR API-kulcs (infó képernyő: indulások)", type: "password" },
] as const;

export function CompanySettingsForm({ settings }: { settings: Record<string, string | null> }) {
  const [pending, startTransition] = useTransition();

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      let failed = false;
      for (const field of FIELDS) {
        const value = formData.get(field.key);
        if (typeof value !== "string") continue;
        // Titkosított mezőnél az álérték ("••••••••") nem küldünk vissza — üresen hagyva változatlan marad.
        if (field.type === "password" && (value === "" || value === "••••••••")) continue;
        const result = await updateSettingAction(field.key, value);
        if (!result.ok) {
          toast.error(result.error);
          failed = true;
        }
      }
      if (!failed) toast.success("Beállítások mentve.");
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cégadatok és integrációk</CardTitle>
      </CardHeader>
      <CardContent>
        <form action={handleSubmit} className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map((field) => (
            <div key={field.key} className="space-y-2">
              <Label htmlFor={field.key}>{field.label}</Label>
              <Input
                id={field.key}
                name={field.key}
                type={field.type}
                defaultValue={field.type === "password" ? "" : settings[field.key] ?? ""}
                placeholder={field.type === "password" ? (settings[field.key] ?? "") : undefined}
              />
            </div>
          ))}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={pending}>
              Mentés
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
