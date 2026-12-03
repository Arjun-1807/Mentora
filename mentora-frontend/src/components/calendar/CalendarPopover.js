"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  Trash2,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import FullCalendarDialog from "@/components/calendar/FullCalendarDialog";
import ScheduleMeetingDialog from "@/components/calendar/ScheduleMeetingDialog";
import { useAuth } from "@/hooks/use-auth";
import { ConnectCalendarButton } from "@/components/dashboard/CalendarConnect";
import { toIsoDate } from "@/components/matches/slots";
import {
  deleteCalendarEvent,
  getCalendarEvents,
  isCalendarNotConnected,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const WEEKDAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"];

/** Local-midnight start of the month and the first day after the visible grid. */
function monthRange(cursor) {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  return { first, next };
}

/** Monday-first leading blanks + the month's days, as Date | null cells. */
function monthCells(cursor) {
  const { first, next } = monthRange(cursor);
  const lead = (first.getDay() + 6) % 7;
  const days = Math.round((next - first) / 86_400_000);
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(first.getFullYear(), first.getMonth(), i + 1)),
  ];
}

/** Local YYYY-MM-DD an event occupies on its start day (all-day events are already a date). */
function eventDay(event) {
  return event.all_day ? event.start : toIsoDate(new Date(event.start));
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function eventWindow(event) {
  return event.all_day ? "All day" : `${formatTime(event.start)} – ${formatTime(event.end)}`;
}

const NOTETAKER_LABEL = {
  scheduled: "Notetaker scheduled",
  joining: "Notetaker joining",
  ready: "Notes ready",
  failed: "Notetaker failed",
};

function EventRow({ event, onDelete, deleting }) {
  return (
    <li className="group rounded-xl border border-border bg-card/60 p-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground" title={event.title}>
            {event.title}
          </p>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{eventWindow(event)}</p>
        </div>
        {event.organizer_self && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onDelete(event)}
            disabled={deleting}
            aria-label={`Delete ${event.title}`}
            className="shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          >
            {deleting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
          </Button>
        )}
      </div>
      {event.notetaker && (
        <Link
          href="/meetings"
          className="mt-2 mr-2 inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {NOTETAKER_LABEL[event.notetaker] || "Notetaker"}
        </Link>
      )}
      {event.meet_link && (
        <a
          href={event.meet_link}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary outline-none hover:bg-primary/15 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Video className="size-3.5" aria-hidden="true" />
          Join Meet
        </a>
      )}
    </li>
  );
}

/**
 * Calendar button + popover (ClickUp-style): a month grid with dots on busy
 * days, the selected day's agenda from Google Calendar, and a "New event"
 * dialog that writes back to Google. `className` styles the trigger.
 */
export default function CalendarPopover({ className }) {
  const { role } = useAuth();
  const isMentor = role === "mentor";
  const today = useMemo(() => new Date(), []);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState(() => toIsoDate(today));
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [notConnected, setNotConnected] = useState(false);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [full, setFull] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const load = useCallback(async () => {
    const { first, next } = monthRange(cursor);
    setLoading(true);
    setError("");
    try {
      const res = await getCalendarEvents(first, next);
      setEvents(res?.events || []);
      setNotConnected(false);
    } catch (err) {
      if (isCalendarNotConnected(err)) setNotConnected(true);
      else if (err?.status !== 0) setError(err?.message || "Could not load your calendar.");
    } finally {
      setLoading(false);
    }
  }, [cursor]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const byDay = useMemo(() => {
    const map = new Map();
    for (const ev of events) {
      const key = eventDay(ev);
      map.set(key, [...(map.get(key) || []), ev]);
    }
    return map;
  }, [events]);

  const dayEvents = byDay.get(selected) || [];
  const cells = useMemo(() => monthCells(cursor), [cursor]);
  const todayIso = toIsoDate(today);

  async function handleDelete(event) {
    setDeletingId(event.id);
    try {
      await deleteCalendarEvent(event.id);
      setEvents((prev) => prev.filter((e) => e.id !== event.id));
      toast.success("Event deleted.");
    } catch (err) {
      toast.error(err?.message || "Could not delete the event.");
    } finally {
      setDeletingId(null);
    }
  }

  function shiftMonth(delta) {
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Open calendar"
              className={cn("rounded-full", className)}
            />
          }
        >
          <CalendarDays aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)] gap-3 p-3">
          {notConnected ? (
            <div className="flex flex-col items-start gap-3 p-1">
              <p className="text-sm text-muted-foreground">
                Connect Google Calendar to see your events here and create new ones.
              </p>
              <ConnectCalendarButton size="sm" />
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-foreground">
                  {cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
                </p>
                <div className="flex items-center gap-0.5">
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                    <ChevronLeft aria-hidden="true" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => shiftMonth(1)} aria-label="Next month">
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-y-1 text-center">
                {WEEKDAY_LABELS.map((d, i) => (
                  <span key={i} className="text-[10px] font-medium uppercase text-muted-foreground">
                    {d}
                  </span>
                ))}
                {cells.map((day, i) => {
                  if (!day) return <span key={`b${i}`} />;
                  const iso = toIsoDate(day);
                  const isSelected = iso === selected;
                  return (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => setSelected(iso)}
                      aria-pressed={isSelected}
                      aria-label={`${day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}${byDay.has(iso) ? `, ${byDay.get(iso).length} events` : ""}`}
                      className={cn(
                        "relative mx-auto flex size-8 items-center justify-center rounded-full text-xs tabular-nums outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                        isSelected
                          ? "bg-primary font-semibold text-primary-foreground"
                          : iso === todayIso
                            ? "font-semibold text-primary ring-1 ring-primary/40"
                            : "text-foreground hover:bg-muted"
                      )}
                    >
                      {day.getDate()}
                      {byDay.has(iso) && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute bottom-0.5 size-1 rounded-full",
                            isSelected ? "bg-primary-foreground" : "bg-primary"
                          )}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-border pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">
                    {new Date(`${selected}T00:00`).toLocaleDateString(undefined, {
                      weekday: "long",
                      day: "numeric",
                      month: "short",
                    })}
                  </p>
                  {isMentor && (
                    <Button type="button" size="xs" variant="outline" onClick={() => setCreating(true)}>
                      <Plus aria-hidden="true" />
                      Schedule
                    </Button>
                  )}
                </div>
                {loading && events.length === 0 ? (
                  <Skeleton className="h-14 w-full rounded-xl" />
                ) : error ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                ) : dayEvents.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">Nothing scheduled.</p>
                ) : (
                  <ul className="max-h-56 space-y-2 overflow-y-auto">
                    {dayEvents.map((ev) => (
                      <EventRow key={ev.id} event={ev} onDelete={handleDelete} deleting={deletingId === ev.id} />
                    ))}
                  </ul>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setFull(true);
                }}
                className="self-start text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Open full calendar →
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>

      <FullCalendarDialog open={full} onOpenChange={setFull} isMentor={isMentor} />
      {isMentor && (
        <ScheduleMeetingDialog
          open={creating}
          onOpenChange={setCreating}
          defaultDate={selected}
          onScheduled={(date) => {
            setSelected(date);
            load();
          }}
        />
      )}
    </>
  );
}
