"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Video } from "lucide-react";
import { toIsoDate } from "@/components/matches/slots";
import { cn } from "@/lib/utils";

const HOUR_H = 56; // px per hour
const GUTTER = 56; // px, time labels
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function startOfWeek(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday first
  return d;
}

export function addDays(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + n);
  return d;
}

function hourLabel(h) {
  if (h === 0) return "";
  const suffix = h < 12 ? "AM" : "PM";
  return `${h % 12 === 0 ? 12 : h % 12} ${suffix}`;
}

function minutesOfDay(date, day) {
  // minutes since `day`'s local midnight, clamped to the day
  return Math.min(1440, Math.max(0, (date - day) / 60000));
}

/** Greedy lane packing so overlapping events sit side by side. */
function layoutDay(items) {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const lanes = [];
  const placed = sorted.map((item) => {
    let lane = lanes.findIndex((end) => end <= item.startMin);
    if (lane === -1) {
      lane = lanes.length;
      lanes.push(item.endMin);
    } else {
      lanes[lane] = item.endMin;
    }
    return { ...item, lane };
  });
  // lane count per overlapping cluster
  return placed.map((item) => {
    const overlapping = placed.filter((o) => o.startMin < item.endMin && o.endMin > item.startMin);
    return { ...item, lanes: Math.max(...overlapping.map((o) => o.lane)) + 1 };
  });
}

function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/**
 * Day/week time grid (hour rows, one column per day, "today" circle, bordered
 * event blocks). Times render in the browser's timezone. `events` follow the
 * GET /calendar/events shape; `onSelect(event)` fires on click.
 */
export default function WeekCalendar({ events, anchor, view, onSelect, className }) {
  const days = useMemo(() => {
    if (view === "day") return [new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate())];
    const start = startOfWeek(anchor);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [anchor, view]);

  const scrollRef = useRef(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Start the view an hour before "now" (or 8 AM when not looking at today).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const showsToday = days.some((d) => toIsoDate(d) === toIsoDate(new Date()));
    const hour = showsToday ? Math.max(0, new Date().getHours() - 1) : 8;
    el.scrollTop = hour * HOUR_H;
  }, [days]);

  const { timed, allDay } = useMemo(() => {
    const timedByDay = new Map();
    const allDayByDay = new Map();
    for (const ev of events) {
      if (ev.all_day) {
        const key = ev.start;
        allDayByDay.set(key, [...(allDayByDay.get(key) || []), ev]);
        continue;
      }
      const start = new Date(ev.start);
      const end = new Date(ev.end);
      for (const day of days) {
        const dayEnd = addDays(day, 1);
        if (start < dayEnd && end > day) {
          const startMin = minutesOfDay(start, day);
          const endMin = Math.max(startMin + 20, minutesOfDay(end, day));
          const key = toIsoDate(day);
          timedByDay.set(key, [...(timedByDay.get(key) || []), { ev, startMin, endMin }]);
        }
      }
    }
    for (const [key, items] of timedByDay) timedByDay.set(key, layoutDay(items));
    return { timed: timedByDay, allDay: allDayByDay };
  }, [events, days]);

  const todayIso = toIsoDate(now);
  const hasAllDay = days.some((d) => (allDay.get(toIsoDate(d)) || []).length > 0);
  const cols = `${GUTTER}px repeat(${days.length}, minmax(0, 1fr))`;

  return (
    <div className={cn("flex min-h-0 flex-col overflow-hidden", className)}>
      {/* One scroller holds a sticky header and the grid, so columns stay aligned. */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-20 bg-background/95 backdrop-blur">
        <div className="grid border-b border-border" style={{ gridTemplateColumns: cols }}>
          <div />
          {days.map((day) => {
            const iso = toIsoDate(day);
            const isToday = iso === todayIso;
            return (
              <div key={iso} className="flex flex-col items-center gap-1 py-3 text-center">
                <span className="text-xs text-muted-foreground">
                  {day.toLocaleDateString(undefined, { weekday: "short" })}
                </span>
                <span
                  className={cn(
                    "flex size-8 items-center justify-center rounded-full text-base font-medium tabular-nums",
                    isToday ? "bg-primary text-primary-foreground" : "text-foreground"
                  )}
                  aria-label={day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
                >
                  {day.getDate()}
                </span>
              </div>
            );
          })}
        </div>

        {hasAllDay && (
          <div className="grid border-b border-border" style={{ gridTemplateColumns: cols }}>
            <div className="px-2 py-1.5 text-right text-[10px] text-muted-foreground">All day</div>
            {days.map((day) => (
              <div key={toIsoDate(day)} className="space-y-1 border-l border-border p-1">
                {(allDay.get(toIsoDate(day)) || []).map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelect?.(ev)}
                    className="block w-full truncate rounded bg-primary/15 px-1.5 py-0.5 text-left text-xs text-foreground outline-none hover:bg-primary/25 focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {ev.title}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        </div>

        <div className="relative grid" style={{ gridTemplateColumns: cols, height: 24 * HOUR_H }}>
          <div className="relative">
            {HOURS.map((h) => (
              <span
                key={h}
                className="absolute right-2 -translate-y-1/2 text-[11px] text-muted-foreground"
                style={{ top: h * HOUR_H }}
              >
                {hourLabel(h)}
              </span>
            ))}
          </div>

          {days.map((day) => {
            const iso = toIsoDate(day);
            const isToday = iso === todayIso;
            const nowMin = now.getHours() * 60 + now.getMinutes();
            return (
              <div
                key={iso}
                className={cn(
                  "relative border-l border-border",
                  isToday ? "bg-primary/[0.04]" : day.getDay() % 6 === 0 && "bg-muted/30"
                )}
              >
                {HOURS.map((h) => (
                  <div key={h} className="absolute inset-x-0 border-t border-border/70" style={{ top: h * HOUR_H }} />
                ))}
                {(timed.get(iso) || []).map(({ ev, startMin, endMin, lane, lanes }) => (
                  <button
                    key={`${ev.id}-${iso}`}
                    type="button"
                    onClick={() => onSelect?.(ev)}
                    title={`${ev.title}\n${timeLabel(ev.start)} – ${timeLabel(ev.end)}`}
                    className={cn(
                      "absolute overflow-hidden rounded-md border px-2 py-1 text-left text-xs leading-tight outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                      ev.organizer_self
                        ? "border-primary/30 border-l-[3px] border-l-primary bg-primary/15 text-foreground hover:bg-primary/25"
                        : "border-border border-l-[3px] border-l-primary/60 bg-card text-foreground hover:bg-accent"
                    )}
                    style={{
                      top: (startMin / 60) * HOUR_H + 1,
                      height: Math.max(20, ((endMin - startMin) / 60) * HOUR_H - 2),
                      left: `calc(${(lane / lanes) * 100}% + 2px)`,
                      width: `calc(${100 / lanes}% - 4px)`,
                    }}
                  >
                    <span className="block truncate font-medium">{ev.title}</span>
                    {endMin - startMin >= 40 && (
                      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        {ev.meet_link && <Video className="size-3" aria-hidden="true" />}
                        {timeLabel(ev.start)}
                      </span>
                    )}
                  </button>
                ))}
                {isToday && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 z-10 flex items-center"
                    style={{ top: (nowMin / 60) * HOUR_H }}
                  >
                    <span className="-ml-1 size-2 rounded-full bg-destructive" />
                    <span className="h-px flex-1 bg-destructive" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
