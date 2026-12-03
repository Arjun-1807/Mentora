"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, NotebookText, Video } from "lucide-react";
import { InlineError, StateCard } from "@/components/StateCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConnectCalendarButton } from "@/components/dashboard/CalendarConnect";
import WeekCalendar, { addDays, startOfWeek } from "@/components/calendar/WeekCalendar";
import { deleteCalendarEvent, getCalendarEvents, isCalendarNotConnected } from "@/lib/api";
import { cn } from "@/lib/utils";

function rangeLabel(days) {
  const first = days[0];
  const last = days[days.length - 1];
  const sameMonth = first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear();
  const month = (d, withYear) => d.toLocaleDateString(undefined, { month: "short", ...(withYear ? { year: "numeric" } : {}) });
  if (days.length === 1) return first.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return sameMonth ? `${month(first, true)}` : `${month(first, false)} – ${month(last, true)}`;
}

function eventTimes(ev) {
  if (ev.all_day) return "All day";
  const f = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${new Date(ev.start).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}, ${f(ev.start)} – ${f(ev.end)}`;
}

function EventDialog({ event, onClose, onDeleted }) {
  const [deleting, setDeleting] = useState(false);
  async function remove() {
    setDeleting(true);
    try {
      await deleteCalendarEvent(event.id);
      toast.success("Event deleted.");
      onDeleted(event.id);
      onClose();
    } catch (err) {
      toast.error(err?.message || "Could not delete the event.");
    } finally {
      setDeleting(false);
    }
  }
  return (
    <Dialog open={Boolean(event)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {event && (
          <>
            <DialogHeader>
              <DialogTitle>{event.title}</DialogTitle>
              <DialogDescription>{eventTimes(event)}</DialogDescription>
            </DialogHeader>
            {event.attendees?.length > 0 && (
              <p className="text-sm text-muted-foreground">Guests: {event.attendees.join(", ")}</p>
            )}
            {event.notetaker && (
              <p className="text-sm text-muted-foreground">
                Mentora Notetaker: {event.notetaker === "ready" ? "notes ready" : event.notetaker}.{" "}
                <Link href="/meetings?view=past" className="text-primary hover:underline">
                  See notes
                </Link>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {event.meet_link && (
                <Button size="sm" render={<a href={event.meet_link} target="_blank" rel="noreferrer" />}>
                  <Video aria-hidden="true" />
                  Join Meet
                </Button>
              )}
              {event.html_link && (
                <Button size="sm" variant="outline" render={<a href={event.html_link} target="_blank" rel="noreferrer" />}>
                  <ExternalLink aria-hidden="true" />
                  Google Calendar
                </Button>
              )}
              {event.organizer_self && (
                <Button size="sm" variant="destructive" onClick={remove} disabled={deleting}>
                  {deleting && <Loader2 className="animate-spin" aria-hidden="true" />}
                  Delete
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function CalendarWorkspace({ jumpTo }) {
  const [anchor, setAnchor] = useState(() => new Date());
  const [view, setView] = useState("week");
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notConnected, setNotConnected] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState(null);

  // A just-scheduled meeting moves the view to its date (and reloads via `days`/anchor change or below).
  useEffect(() => {
    if (jumpTo) setAnchor(new Date(`${jumpTo.date}T00:00`));
  }, [jumpTo]);

  const days = useMemo(
    () => (view === "day" ? [anchor] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor), i))),
    [anchor, view]
  );

  const load = useCallback(async () => {
    const from = new Date(days[0].getFullYear(), days[0].getMonth(), days[0].getDate());
    const to = addDays(days[days.length - 1], 1);
    setLoading(true);
    setError("");
    try {
      const res = await getCalendarEvents(from, to);
      setEvents(res?.events || []);
      setNotConnected(false);
    } catch (err) {
      if (isCalendarNotConnected(err)) setNotConnected(true);
      else if (err?.status !== 0) setError(err?.message || "Could not load your calendar.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load, jumpTo]);

  function step(dir) {
    setAnchor((a) => addDays(a, dir * (view === "day" ? 1 : 7)));
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => step(-1)} aria-label="Previous">
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => step(1)} aria-label="Next">
            <ChevronRight aria-hidden="true" />
          </Button>
          <h2 className="ml-2 text-base font-medium text-foreground">{rangeLabel(days)}</h2>
          <Button type="button" variant="outline" size="xs" className="ml-2" onClick={() => setAnchor(new Date())}>
            Today
          </Button>
        </div>
        <div className="flex items-center gap-2">
          {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
          <div role="group" aria-label="View" className="flex rounded-md border border-border p-0.5">
            {["day", "week"].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                aria-pressed={view === v}
                className={cn(
                  "rounded px-3 py-1 text-sm capitalize outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  view === v ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>

      {notConnected ? (
        <StateCard
          icon={NotebookText}
          title="Connect your Google Calendar"
          description="Your meetings appear here once your calendar is connected."
          actions={<ConnectCalendarButton />}
        />
      ) : (
        <>
          {error && <InlineError message={error} />}
          <div className="surface min-h-0 flex-1 rounded-xl">
            <WeekCalendar events={events} anchor={anchor} view={view} onSelect={setPicked} className="h-full" />
          </div>
        </>
      )}

      <EventDialog
        event={picked}
        onClose={() => setPicked(null)}
        onDeleted={(id) => setEvents((prev) => prev.filter((e) => e.id !== id))}
      />
    </div>
  );
}

