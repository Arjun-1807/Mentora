"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Clock, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { getNotetakerMeetings } from "@/lib/api";

export function formatMeetingDate(value) {
  if (!value) return "";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function meetingTimeLabel(meeting) {
  if (!meeting?.start_time) return "";
  return meeting.end_time ? `${meeting.start_time} – ${meeting.end_time}` : meeting.start_time;
}

function Section({ title, items }) {
  if (!items?.length) return null;
  return (
    <div>
      <h4 className="mb-1 text-sm font-medium text-foreground">{title}</h4>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Details of a meeting stored on a match (`match.meeting`): date, time, Meet
 * link and, once the Mentora Notetaker has processed the call, its notes.
 * Notes are looked up from the caller's notetaker meetings by calendar event id.
 */
export default function MeetingDetailsDialog({ match, open, onOpenChange, counterpart }) {
  const meeting = match?.meeting || null;
  const [notes, setNotes] = useState(undefined); // undefined = loading, null = none
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!open || !meeting) return undefined;
    let cancelled = false;
    setNotes(undefined);
    setStatus(null);
    getNotetakerMeetings()
      .then((res) => {
        if (cancelled) return;
        const found = (res?.meetings || []).find(
          (m) => (meeting.event_id && m.event_id === meeting.event_id) || (meeting.meet_link && m.meet_link === meeting.meet_link)
        );
        setNotes(found?.notes || null);
        setStatus(found?.status || null);
      })
      .catch(() => {
        if (!cancelled) setNotes(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, meeting]);

  const title = meeting?.title || (counterpart ? `Meeting with ${counterpart}` : "Meeting");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{counterpart ? `With ${counterpart}` : "Meeting details"}</DialogDescription>
        </DialogHeader>

        {!meeting ? (
          <p className="text-sm text-muted-foreground">No meeting has been scheduled for this match yet.</p>
        ) : (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="flex items-center gap-2">
                <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
                <div>
                  <dt className="text-xs text-muted-foreground">Date</dt>
                  <dd className="font-medium text-foreground">{formatMeetingDate(meeting.date) || "—"}</dd>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
                <div>
                  <dt className="text-xs text-muted-foreground">Time</dt>
                  <dd className="font-medium text-foreground">{meetingTimeLabel(meeting) || "—"}</dd>
                </div>
              </div>
            </dl>

            {meeting.meet_link && (
              <Button variant="outline" size="sm" render={<a href={meeting.meet_link} target="_blank" rel="noreferrer" />}>
                <Video aria-hidden="true" />
                Open Meet
              </Button>
            )}

            <div className="border-t border-border pt-4">
              <h3 className="mb-2 text-sm font-medium text-foreground">Notes</h3>
              {notes === undefined ? (
                <Skeleton className="h-20 w-full rounded-lg" />
              ) : notes ? (
                <div className="space-y-4">
                  <p className="text-sm leading-relaxed text-foreground">{notes.summary}</p>
                  <Section title="Key points" items={notes.key_points} />
                  <Section title="Decisions" items={notes.decisions} />
                  <Section title="Action items" items={(notes.action_items || []).map((a) => `${a.owner}: ${a.task}`)} />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {status === "scheduled" || status === "joining" || status === "recording" || status === "processing"
                    ? "The notetaker is on it. Notes appear here once the call has ended."
                    : "No notes for this meeting yet. Notes are created when the Mentora Notetaker joins the call."}
                </p>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
