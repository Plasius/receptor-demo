"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { updateCampaignStatusAction } from "@/server/campaign/actions";
import { Badge } from "@/components/ui/badge";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { hu } from "@/lib/hu";

type CampaignRow = {
  id: string;
  title: string;
  status: string;
  clientName: string;
  startDate: string;
  endDate: string;
  networkNames: string[];
  bookingCount: number;
  totalMonthlyPriceMinor: number;
  documentId: string | null;
  hasInvoices: boolean;
};

const STATUS_VARIANT: Record<string, "default" | "outline" | "secondary" | "destructive"> = {
  order_pending_send: "outline",
  order_pending_reply: "outline",
  contract_pending_send: "secondary",
  contract_pending_reply: "secondary",
  fulfilling: "default",
  closed: "secondary",
};

function StatusCell({ campaignId, status, canEdit }: { campaignId: string; status: string; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();

  if (!canEdit) {
    return <Badge variant={STATUS_VARIANT[status] ?? "outline"}>{hu.campaign.status[status as keyof typeof hu.campaign.status] ?? status}</Badge>;
  }

  function handleChange(value: string | null) {
    if (!value || value === status) return;
    startTransition(async () => {
      const result = await updateCampaignStatusAction(campaignId, value);
      if (!result.ok) toast.error(result.error);
    });
  }

  return (
    <Select
      items={hu.campaign.status}
      value={status}
      onValueChange={handleChange}
      disabled={pending}
    >
      <SelectTrigger className="h-8 w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(hu.campaign.status).map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function CampaignsList({ campaigns, canEdit }: { campaigns: CampaignRow[]; canEdit: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{hu.campaign.plural}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{hu.campaign.singular}</TableHead>
              <TableHead>{hu.client.singular}</TableHead>
              <TableHead>{hu.network.plural}</TableHead>
              <TableHead>Slotok</TableHead>
              <TableHead>Havi díj</TableHead>
              <TableHead>Időszak</TableHead>
              <TableHead>{hu.common.status}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {campaigns.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  {hu.common.noData}
                </TableCell>
              </TableRow>
            )}
            {campaigns.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.title}</TableCell>
                <TableCell>{c.clientName}</TableCell>
                <TableCell>{c.networkNames.join(", ") || "—"}</TableCell>
                <TableCell>{c.bookingCount}</TableCell>
                <TableCell>{formatMoney(c.totalMonthlyPriceMinor)}</TableCell>
                <TableCell>
                  {formatDate(c.startDate)} – {formatDate(c.endDate)}
                </TableCell>
                <TableCell>
                  <StatusCell campaignId={c.id} status={c.status} canEdit={canEdit} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
