"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ConnectCalendarButton } from "@/components/dashboard/CalendarConnect";
import { toIsoDate } from "@/components/matches/slots";
import { getMentorMatches, isCalendarNotConnected, scheduleMentorMeeting } from "@/lib/api";
import { cn } from "@/lib/utils";

function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(":").map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function startupLabel(match) {
  const profile = match.startup_profile || {};
  return profile.domain ? `${profile.domain} startup` : "Startup";
}

/**
 * Mentor-only "Schedule a meeting": pick one of the startups you accepted,
 * a date and a time. The startup is invited on Google Calendar and emailed.
 * `defaultDate` is a YYYY-MM-DD string; `onScheduled()` fires after success.
 */
export default function ScheduleMeetingDialog({ open, onOpenChange, defaultDate, onScheduled }) {
  const [matches, setMatches] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [matchId, setMatchId] = useState("");
  const [date, setDate] = useState(defaultDate || toIsoDate(new Date()));
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("10:30");
  const [description, setDescription] = useState("");
  const [notetaker, setNotetaker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsConnect, setNeedsConnect] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDate(defaultDate || toIsoDate(new Date()));
    setError("");
    setNeedsConnect(false);
    setLoadError("");
    getMentorMatches({ status: "accepted,meeting_scheduled" })
      .then((res) => {
        const list = res?.matches || [];
        setMatches(list);
        setMatchId((prev) => prev || list.find((m) => m.status === "accepted")?.match_id || list[0]?.match_id || "");
      })
      .catch((err) => setLoadError(err?.message || "Could not load your accepted startups."));
  }, [open, defaultDate]);

  const selected = useMemo(() => matches?.find((m) => m.match_id === matchId), [matches, matchId]);

  async function submit(e) {
    e.preventDefault();
    if (!selected) return setError("Choose a startup first.");
    if (start >= end) return setError("The end time must be after the start time.");
    setBusy(true);
    setError("");
    try {
      await scheduleMentorMeeting({
        match_id: selected.match_id,
        date,
        start_time: start,
        end_time: end,
        description,
        notetaker,
      });
      toast.success(`Meeting scheduled. ${selected.startup_email || "The startup"} was invited and notified.`);
      setDescription("");
      onOpenChange(false);
      onScheduled?.(date);
    } catch (err) {
      if (isCalendarNotConnected(err)) setNeedsConnect(true);
      setError(err?.message || "Could not schedule the meeting.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Schedule a meeting</DialogTitle>
            <DialogDescription>
              Pick a startup you accepted. It lands on both calendars with a Meet link, and they get notified.
            </DialogDescription>
          </DialogHeader>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Startup</legend>
            {loadError ? (
              <p role="alert" className="text-sm text-destructive">
                {loadError}
              </p>
            ) : !matches ? (
              <Skeleton className="h-16 w-full rounded-lg" />
            ) : matches.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                No accepted startups yet. Accept a request on your dashboard first, then schedule here.
              </p>
            ) : (
              <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                {matches.map((m) => (
                  <li key={m.match_id}>
                    <label
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 transition-colors",
                        matchId === m.match_id ? "border-primary bg-primary/8" : "border-border hover:bg-muted"
                      )}
                    >
                      <input
                        type="radio"
                        name="startup"
                        value={m.match_id}
                        checked={matchId === m.match_id}
                        onChange={() => setMatchId(m.match_id)}
                        className="accent-[var(--primary)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">{startupLabel(m)}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[m.startup_profile?.stage, m.startup_email].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {m.status === "meeting_scheduled" && (
                        <span className="shrink-0 text-[11px] text-muted-foreground">Already scheduled</span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="sm-date">Date</Label>
              <Input id="sm-date" type="date" value={date} min={toIsoDate(new Date())} onChange={(e) => setDate(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sm-start">Start</Label>
              <Input
                id="sm-start"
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
              <Label htmlFor="sm-end">End</Label>
              <Input id="sm-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sm-desc">Agenda (optional)</Label>
            <Input id="sm-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="sm-notes">Mentora Notetaker</Label>
              <Switch id="sm-notes" checked={notetaker} onCheckedChange={setNotetaker} />
            </div>
            <p className="text-xs text-muted-foreground">
              Joins the Meet, transcribes it and emails notes to both of you. Attendees are told it records.
            </p>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {needsConnect && <ConnectCalendarButton size="sm" />}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !selected}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              Schedule &amp; notify
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
