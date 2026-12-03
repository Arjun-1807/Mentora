"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Mail,
  NotebookText,
  Video,
} from "lucide-react";
import AuthGuard from "@/components/AuthGuard";
import PageWrapper from "@/components/layout/PageWrapper";
import { InlineError, StateCard } from "@/components/StateCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConnectCalendarButton } from "@/components/dashboard/CalendarConnect";
import CalendarWorkspace from "@/components/calendar/CalendarWorkspace";
import ScheduleMeetingDialog from "@/components/calendar/ScheduleMeetingDialog";
import WeekCalendar, { addDays, startOfWeek } from "@/components/calendar/WeekCalendar";
import { useAuth } from "@/hooks/use-auth";
import {
  deleteCalendarEvent,
  getCalendarEvents,
  getNotetakerMeeting,
  getNotetakerMeetings,
  isCalendarNotConnected,
  resendMeetingNotes,
} from "@/lib/api";
import { toIsoDate } from "@/components/matches/slots";
import { cn } from "@/lib/utils";

const STATUS = {
  scheduled: { label: "Scheduled", variant: "info" },
  joining: { label: "Notetaker in the meeting", variant: "warning" },
  ready: { label: "Notes ready", variant: "success" },
  failed: { label: "Failed", variant: "danger" },
};

function StatusBadge({ status }) {
  const s = STATUS[status] || { label: status, variant: "secondary" };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

function when(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function List() {
  const [meetings, setMeetings] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    getNotetakerMeetings()
      .then((res) => setMeetings(res?.meetings || []))
      .catch((err) => setError(err?.message || "Could not load your meetings."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const anyPending = meetings?.some((m) => m.status === "scheduled" || m.status === "joining");
  useEffect(() => {
    if (!anyPending) return undefined;
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [anyPending, load]);

  if (error) return <InlineError message={error} />;
  if (!meetings) return <Skeleton className="h-40 w-full rounded-2xl" />;
  if (meetings.length === 0) {
    return (
      <StateCard
        icon={NotebookText}
        title="No notetaker meetings yet"
        description="Create an event from the calendar, switch on Mentora Notetaker, and the notes will show up here."
      />
    );
  }
  return (
    <ul className="space-y-3">
      {meetings.map((m) => (
        <li key={m.id}>
          <Link
            href={`/meetings?id=${m.id}`}
            className="surface flex items-center justify-between gap-3 rounded-2xl p-4 outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <div className="min-w-0">
              <p className="truncate font-medium text-foreground">{m.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{when(m.start)}</p>
            </div>
            <StatusBadge status={m.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Section({ title, items }) {
  if (!items?.length) return null;
  return (
    <div>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function Detail({ id }) {
  const router = useRouter();
  const [meeting, setMeeting] = useState(null);
  const [error, setError] = useState("");
  const [resending, setResending] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);

  const load = useCallback(() => {
    getNotetakerMeeting(id)
      .then(setMeeting)
      .catch((err) => setError(err?.status === 404 ? "We couldn't find that meeting." : err?.message || "Could not load the meeting."));
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Notes are produced after the call ends: keep checking while it is pending.
  const pending = meeting?.status === "scheduled" || meeting?.status === "joining";
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [pending, load]);

  async function resend() {
    setResending(true);
    try {
      await resendMeetingNotes(id);
      toast.success("Notes emailed to all participants.");
      load();
    } catch (err) {
      toast.error(err?.message || "Could not send the email.");
    } finally {
      setResending(false);
    }
  }

  const back = (
    <Button type="button" variant="ghost" size="sm" onClick={() => router.push("/meetings")} className="-ml-2">
      <ArrowLeft aria-hidden="true" />
      All meetings
    </Button>
  );

  if (error) {
    return (
      <div className="space-y-4">
        {back}
        <InlineError message={error} />
      </div>
    );
  }
  if (!meeting) return <Skeleton className="h-64 w-full rounded-2xl" />;

  const notes = meeting.notes;
  return (
    <div className="space-y-5">
      {back}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-xl">{meeting.title}</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">{when(meeting.start)}</p>
            </div>
            <StatusBadge status={meeting.status} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Participants: {meeting.participants.join(", ")}</p>
        </CardHeader>
        <CardContent className="space-y-5">
          {notes ? (
            <>
              <p className="text-sm leading-relaxed text-foreground">{notes.summary}</p>
              <Section title="Key points" items={notes.key_points} />
              <Section title="Decisions" items={notes.decisions} />
              <Section title="Action items" items={(notes.action_items || []).map((a) => `${a.owner}: ${a.task}`)} />
            </>
          ) : meeting.status === "failed" ? (
            <p className="text-sm text-destructive">{meeting.error || "Notes could not be created for this meeting."}</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {meeting.status === "scheduled"
                ? "The notetaker will join when the meeting starts. Admit it from the Meet lobby if asked."
                : "The notetaker is in the meeting. Notes appear here and are emailed once the call ends."}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {meeting.meet_link && (
              <Button variant="outline" size="sm" render={<a href={meeting.meet_link} target="_blank" rel="noreferrer" />}>
                <Video aria-hidden="true" />
                Open Meet
              </Button>
            )}
            {notes && (
              <Button type="button" variant="outline" size="sm" onClick={resend} disabled={resending}>
                {resending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Mail aria-hidden="true" />}
                {meeting.emailed ? "Email notes again" : "Email notes"}
              </Button>
            )}
          </div>

          {meeting.transcript?.length > 0 && (
            <div className="border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setShowTranscript((v) => !v)}
                aria-expanded={showTranscript}
                className="flex items-center gap-1.5 text-sm font-medium text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ChevronDown className={`size-4 transition-transform ${showTranscript ? "rotate-180" : ""}`} aria-hidden="true" />
                Transcript
              </button>
              {showTranscript && (
                <div className="mt-3 max-h-96 space-y-2 overflow-y-auto text-sm">
                  {meeting.transcript.map((line, i) => (
                    <p key={i}>
                      <span className="font-medium text-foreground">{line.speaker}: </span>
                      <span className="text-muted-foreground">{line.text}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function MeetingsContent({ jumpTo }) {
  const params = useSearchParams();
  const id = params.get("id");
  if (id) return <Detail key={id} id={id} />;
  return params.get("view") === "past" ? <List /> : <div className="h-[calc(100vh-13rem)] min-h-[28rem]">
      <CalendarWorkspace jumpTo={jumpTo} />
    </div>;
}

export default function MeetingsPage() {
  const { role } = useAuth();
  const router = useRouter();
  const isMentor = role === "mentor";
  const [scheduling, setScheduling] = useState(false);
  const [jumpTo, setJumpTo] = useState(null);
  return (
    <AuthGuard>
      <main className="flex-1">
        <PageWrapper className="max-w-6xl">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-medium tracking-tight text-foreground">Meetings</h1>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => router.push("/meetings?view=past")}>
                Past meetings
              </Button>
              {isMentor && (
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="outline" />}>
                    New meeting
                    <ChevronDown aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-52">
                    <DropdownMenuItem
                      onClick={() => {
                        router.push("/meetings");
                        setScheduling(true);
                      }}
                    >
                      <CalendarPlus aria-hidden="true" />
                      Schedule with a startup
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
          {/* useSearchParams needs a Suspense boundary or `next build` fails. */}
          <Suspense fallback={<Skeleton className="h-40 w-full rounded-2xl" />}>
            <MeetingsContent jumpTo={jumpTo} />
          </Suspense>
          {isMentor && (
            <ScheduleMeetingDialog
              open={scheduling}
              onOpenChange={setScheduling}
              defaultDate={toIsoDate(new Date())}
              onScheduled={(date) => setJumpTo({ date, at: Date.now() })}
            />
          )}
        </PageWrapper>
      </main>
    </AuthGuard>
  );
}
