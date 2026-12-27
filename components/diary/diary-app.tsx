"use client";

import { useState } from "react";

import { NOTE_WALL_UI_ENABLED } from "@/lib/feature-flags";
import { DiaryEntriesApp } from "./diary-entries-app";
import { NoteWallApp } from "./note-wall-app";

type DiaryAppProps = {
  onClose: () => void;
  onNotice?: (message: string) => void;
};

export function DiaryApp({ onClose, onNotice }: DiaryAppProps) {
  const [notesOpen, setNotesOpen] = useState(false);

  if (NOTE_WALL_UI_ENABLED && notesOpen) {
    return <NoteWallApp onBack={() => setNotesOpen(false)} onNotice={onNotice} />;
  }
  return <DiaryEntriesApp onBack={onClose} onNotice={onNotice} onOpenNotes={NOTE_WALL_UI_ENABLED ? () => setNotesOpen(true) : undefined} />;
}
