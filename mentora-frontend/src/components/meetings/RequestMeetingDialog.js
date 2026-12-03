"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toIsoDate } from "@/components/matches/slots";
import { createMeetingRequest } from "@/lib/api";
import { cn } from "@/lib/utils";

function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(":").map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Startup-only: ask an accepted mentor for a meeting at a date and time.
 * `mentors` is `[{match_id, name}]`; the mentor then accepts (creating the
 * Google Calendar event) or declines from their dashboard.
 */
export default function RequestMeetingDialog({ open, onOpenChange, mentors, onRequested }) {
  const [matchId, setMatchId] = useState("");
  const [date, setDate] = useState(toIsoDate(new Date()));
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("10:30");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setMatchId((prev) => (mentors.some((m) => m.match_id === prev) ? prev : mentors[0]?.match_id || ""));
  }, [open, mentors]);

  async function submit(e) {
    e.preventDefault();
    if (!matchId) return setError("Choose a mentor first.");
    if (start >= end) return setError("The end time must be after the start time.");
    setBusy(true);
    setError("");
    try {
      await createMeetingRequest({ match_id: matchId, date, start_time: start, end_time: end, message });
      toast.success("Request sent. You'll get the calendar invite once your mentor accepts.");
      setMessage("");
      onOpenChange(false);
      onRequested?.();
    } catch (err) {
      setError(err?.message || "Could not send the request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Request a meeting</DialogTitle>
            <DialogDescription>
              Suggest a date and time. If your mentor agrees, a Google Calendar event with a Meet link is created.
            </DialogDescription>
          </DialogHeader>

          {mentors.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
              You can request a meeting once a mentor has accepted your match.
            </p>
          ) : (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">Mentor</legend>
              <ul className="max-h-40 space-y-1.5 overflow-y-auto">
                {mentors.map((m) => (
                  <li key={m.match_id}>
                    <label
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 transition-colors",
                        matchId === m.match_id ? "border-primary bg-primary/8" : "border-border hover:bg-muted"
                      )}
                    >
                      <input
                        type="radio"
                        name="mentor"
                        checked={matchId === m.match_id}
                        onChange={() => setMatchId(m.match_id)}
                        className="accent-[var(--primary)]"
                      />
                      <span className="truncate text-sm font-medium text-foreground">{m.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="rm-date">Date</Label>
              <Input id="rm-date" type="date" value={date} min={toIsoDate(new Date())} onChange={(e) => setDate(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rm-start">Start</Label>
              <Input
                id="rm-start"
                type="time"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  if (e.target.value) setEnd(addMinutes(e.target.value, 30));
                }}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rm-end">End</Label>
              <Input id="rm-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rm-msg">What would you like to discuss? (optional)</Label>
            <Input id="rm-msg" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} />
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || mentors.length === 0}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              Send request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
