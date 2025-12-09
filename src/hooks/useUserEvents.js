import { useEffect, useState } from "react";
import {
  collection,
  query,
  onSnapshot,
  doc,
  updateDoc,
} from "firebase/firestore";
import { db } from "../../firebaseConfig";
import { expandRecurringEvent, isRecurringEvent } from "../utils/rruleHelper";

export function useUserEvents(userId, visibleDateRange = null) {
  const [events, setEvents] = useState({});
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }

    const eventsRef = collection(db, "users", userId, "events");
    const q = query(eventsRef);

    const unsub = onSnapshot(q, (snapshot) => {
      const allItems = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));

      // Separate events with dates from tasks
      const eventsWithDates = allItems.filter((item) => item.start && item.end);
      const tasksWithoutDates = allItems.filter(
        (item) => !item.start || !item.end
      );

      // Determine expansion range
      let expandStart = new Date();
      let expandEnd = new Date(
        expandStart.getTime() + 90 * 24 * 60 * 60 * 1000
      );

      // If viewport range is provided, expand to include buffer
      if (visibleDateRange) {
        const bufferDays = 14; // 2 weeks buffer on each side
        expandStart = new Date(
          visibleDateRange.start.getTime() - bufferDays * 24 * 60 * 60 * 1000
        );
        expandEnd = new Date(
          visibleDateRange.end.getTime() + bufferDays * 24 * 60 * 60 * 1000
        );
      }

      // Expand recurring events
      const expandedEvents = [];
      eventsWithDates.forEach((event) => {
        if (isRecurringEvent(event)) {
          const expanded = expandRecurringEvent(event, expandStart, expandEnd);
          expandedEvents.push(...expanded);
        } else {
          expandedEvents.push(event);
        }
      });

      // Create an object keyed by date string (YYYY-MM-DD)
      const eventsObj = {};
      expandedEvents.forEach((event) => {
        // Handle Firestore Timestamp
        const startDate = event.start.toDate
          ? event.start.toDate()
          : new Date(event.start);
        const dateKey = startDate.toISOString().split("T")[0];

        if (!eventsObj[dateKey]) {
          eventsObj[dateKey] = [];
        }
        eventsObj[dateKey].push({
          ...event,
          start: startDate.toISOString(),
          end: event.end.toDate ? event.end.toDate().toISOString() : event.end,
        });
      });

      setEvents(eventsObj);
      setTasks([...tasksWithoutDates]);
      setLoading(false);
    });

    return () => unsub();
  }, [userId, visibleDateRange]);

  const updateEventDates = async (eventId, start, end) => {
    if (!userId) return;
    try {
      const eventRef = doc(db, "users", userId, "events", eventId);
      await updateDoc(eventRef, {
        start: start,
        end: end,
      });
    } catch (err) {
      console.error("Error updating event dates:", err);
    }
  };

  return { events, tasks, loading, updateEventDates };
}
