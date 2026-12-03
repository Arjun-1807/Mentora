"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConnectCalendarButton } from "@/components/dashboard/CalendarConnect";
import { formatMeetingDate } from "@/components/meetings/MeetingDetailsDialog";
import { acceptMeetingRequest, declineMeetingRequest, getMeetingRequests, isCalendarNotConnected } from "@/lib/api";

/** Mentor view: pending meeting requests from startups with Accept / Decline. */
export default function MeetingRequestsPanel({ onChanged }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState({});
  const [needsConnect, setNeedsConnect] = useState(false);

  const load = useCallback(() => {
    getMeetingRequests()
      .then((res) => setItems((res?.requests || []).filter((r) => r.status === "pending")))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function answer(item, action) {
    setBusy((b) => ({ ...b, [item.id]: action }));
    try {
      if (action === "accept") {
        await acceptMeetingRequest(item.id);
        toast.success("Accepted. The event was added to your calendar and the startup was invited.");
      } else {
        await declineMeetingRequest(item.id);
        toast.success("Request declined.");
      }
      setItems((prev) => prev.filter((r) => r.id !== item.id));
      onChanged?.();
    } catch (err) {
      if (isCalendarNotConnected(err)) setNeedsConnect(true);
      toast.error(err?.message || "Could not update the request.");
    } finally {
      setBusy((b) => ({ ...b, [item.id]: null }));
    }
  }

  if (items.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="size-4 text-primary" aria-hidden="true" />
          Meeting requests
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {items.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{r.startup_name}</p>
              <p className="text-xs text-muted-foreground">
                {formatMeetingDate(r.date)} · {r.start_time} – {r.end_time}
              </p>
              {r.message && <p className="mt-1 text-xs text-muted-foreground">“{r.message}”</p>}
            </div>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" disabled={!!busy[r.id]} onClick={() => answer(r, "decline")}>
                {busy[r.id] === "decline" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <X aria-hidden="true" />}
                Decline
              </Button>
              <Button type="button" size="sm" disabled={!!busy[r.id]} onClick={() => answer(r, "accept")}>
                {busy[r.id] === "accept" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
                Accept
              </Button>
            </div>
          </div>
        ))}
        {needsConnect && <ConnectCalendarButton size="sm" />}
      </CardContent>
    </Card>
  );
}
