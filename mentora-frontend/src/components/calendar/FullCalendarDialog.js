"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarPlus, NotebookText, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import CalendarWorkspace from "@/components/calendar/CalendarWorkspace";
import ScheduleMeetingDialog from "@/components/calendar/ScheduleMeetingDialog";
import { toIsoDate } from "@/components/matches/slots";

/**
 * Full-screen calendar: a Dialog that covers the whole viewport. Mentors get
 * "Schedule" in the header; startups only view. Esc or the X closes it.
 */
export default function FullCalendarDialog({ open, onOpenChange, isMentor }) {
  const [scheduling, setScheduling] = useState(false);
  const [jumpTo, setJumpTo] = useState(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-0 left-0 flex h-dvh data-open:zoom-in-100 data-closed:zoom-out-100 w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
      >
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <DialogTitle className="text-lg font-medium tracking-tight">Calendar</DialogTitle>
            <DialogDescription className="sr-only">
              Your Google Calendar events for the selected week or day.
            </DialogDescription>
          </div>
          <div className="flex items-center gap-2">
            {isMentor && (
              <Button size="sm" onClick={() => setScheduling(true)}>
                <CalendarPlus aria-hidden="true" />
                <span className="hidden sm:inline">Schedule with a startup</span>
                <span className="sm:hidden">Schedule</span>
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              render={<Link href="/meetings?view=past" onClick={() => onOpenChange(false)} />}
            >
              <NotebookText aria-hidden="true" />
              <span className="hidden sm:inline">Meeting notes</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => onOpenChange(false)}
              aria-label="Close calendar"
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        </header>
        <div className="min-h-0 flex-1 p-3 sm:p-5">
          {open && <CalendarWorkspace jumpTo={jumpTo} />}
        </div>
        {isMentor && (
          <ScheduleMeetingDialog
            open={scheduling}
            onOpenChange={setScheduling}
            defaultDate={toIsoDate(new Date())}
            onScheduled={(date) => setJumpTo({ date, at: Date.now() })}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
