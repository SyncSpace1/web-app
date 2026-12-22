"use client";
import { useEffect, useState } from "react";
import { subscribeLevelsFrom } from "@/lib/firestore/sharing";
import type { Visibility } from "@/lib/types";

/** What each friend shares with me, known before their name is clicked. `uids` is comma-separated. */
export function useFriendLevels(uids: string, me: string): Record<string, Visibility> {
  const [levels, setLevels] = useState<Record<string, Visibility>>({});
  useEffect(() => subscribeLevelsFrom(uids ? uids.split(",") : [], me, (uid, level) => setLevels((s) => ({ ...s, [uid]: level }))), [uids, me]);
  return levels;
}
