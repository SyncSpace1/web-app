import { useState, useMemo, useEffect } from "react";
import {
  collection,
  getDocs,
  doc,
  setDoc,
  query,
  where,
  addDoc,
} from "firebase/firestore";
import { db } from "../../firebaseConfig";
import styles from "@/components/addEvent.module.css";

const DEFAULT_COLORS = [
  "#EF233C",
  "#F77F00",
  "#FCBF49",
  "#06D6A0",
  "#118AB2",
  "#8338EC",
  "#FF006E",
  "#6C757D",
];

export default function AddEvent({
  selectedTimeRange,
  setSelectedTimeRange,
  userId,
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [eventTypes, setEventTypes] = useState([]);
  const [groups, setGroups] = useState([]);
  const [selectedEventType, setSelectedEventType] = useState(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [newEventTypeName, setNewEventTypeName] = useState("");
  const [newEventTypeColor, setNewEventTypeColor] = useState(DEFAULT_COLORS[0]);

  const startDate = useMemo(() => {
    return selectedTimeRange?.[0] ? new Date(selectedTimeRange[0]) : new Date();
  }, [selectedTimeRange]);

  const endDate = useMemo(() => {
    return selectedTimeRange?.[1] ? new Date(selectedTimeRange[1]) : new Date();
  }, [selectedTimeRange]);

  const formatDateInput = (date) => {
    return date.toISOString().split("T")[0];
  };

  const formatTimeInput = (date) => {
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${hours}:${minutes}`;
  };

  const handleStartDateChange = (e) => {
    const newDate = new Date(e.target.value);
    newDate.setHours(startDate.getHours(), startDate.getMinutes());
    setSelectedTimeRange([newDate.getTime(), selectedTimeRange[1]]);
  };

  const handleStartTimeChange = (e) => {
    const [hours, minutes] = e.target.value.split(":");
    const newDate = new Date(startDate);
    newDate.setHours(parseInt(hours), parseInt(minutes));
    setSelectedTimeRange([newDate.getTime(), selectedTimeRange[1]]);
  };

  const handleEndDateChange = (e) => {
    const newDate = new Date(e.target.value);
    newDate.setHours(endDate.getHours(), endDate.getMinutes());
    setSelectedTimeRange([selectedTimeRange[0], newDate.getTime()]);
  };

  const handleEndTimeChange = (e) => {
    const [hours, minutes] = e.target.value.split(":");
    const newDate = new Date(endDate);
    newDate.setHours(parseInt(hours), parseInt(minutes));
    setSelectedTimeRange([selectedTimeRange[0], newDate.getTime()]);
  };

  const fetchEventTypes = async () => {
    if (!userId) return;

    try {
      const eventTypesRef = collection(db, "users", userId, "eventTypes");
      const snapshot = await getDocs(eventTypesRef);
      const types = snapshot.docs.map((doc) => ({
        id: doc.id,
        name: doc.id,
        type: "eventType",
        ...doc.data(),
      }));
      setEventTypes(types);
    } catch (error) {
      console.error("Error fetching event types:", error);
    }
  };

  const fetchGroups = async () => {
    if (!userId) return;

    try {
      const groupsRef = collection(db, "groups");
      const q = query(groupsRef, where("members", "array-contains", userId));
      const snapshot = await getDocs(q);
      const groupsList = snapshot.docs.map((doc) => ({
        id: doc.id,
        type: "group",
        ...doc.data(),
      }));
      setGroups(groupsList);
    } catch (error) {
      console.error("Error fetching groups:", error);
    }
  };

  const handleCreateEventType = async () => {
    if (!newEventTypeName.trim() || !userId) return;

    try {
      const eventTypeRef = doc(
        db,
        "users",
        userId,
        "eventTypes",
        newEventTypeName
      );
      await setDoc(eventTypeRef, {
        color: newEventTypeColor,
      });

      // Refresh event types
      await fetchEventTypes();

      // Reset form
      setNewEventTypeName("");
      setNewEventTypeColor(DEFAULT_COLORS[0]);
      setIsCreatingNew(false);
    } catch (error) {
      console.error("Error creating event type:", error);
    }
  };

  const handleCancel = () => {
    setSelectedTimeRange([]);
  };

  const handleSave = async () => {
    if (!title.trim() || !selectedEventType) return;

    try {
      const eventData = {
        title,
        description,
        color: selectedEventType.color,
        eventType: selectedEventType.name,
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        createdAt: new Date().toISOString(),
      };

      if (selectedEventType.type === "group") {
        // Save to group events
        const groupEventsRef = collection(
          db,
          "groups",
          selectedEventType.id,
          "events"
        );
        await addDoc(groupEventsRef, eventData);
      } else {
        // Save to user events
        const userEventsRef = collection(db, "users", userId, "events");
        await addDoc(userEventsRef, eventData);
      }

      // Reset and close
      setSelectedTimeRange([]);
    } catch (error) {
      console.error("Error saving event:", error);
    }
  };

  useEffect(() => {
    fetchEventTypes();
    fetchGroups();
  }, [userId]);

  return (
    <div className={styles.container}>
      <h3>Add Event</h3>
      <input
        type="text"
        placeholder="Title"
        className="blended full-width"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <hr />
      <div className={styles.dateTimeRow}>
        <input
          type="date"
          className="blended"
          value={formatDateInput(startDate)}
          onChange={handleStartDateChange}
        />
        {endDate.getDate() != startDate.getDate() && (
          <>
            <span className={styles.separator}>→</span>
            <input
              type="date"
              className="blended"
              value={formatDateInput(endDate)}
              onChange={handleEndDateChange}
            />
          </>
        )}
      </div>
      <div className={styles.dateTimeRow}>
        <input
          type="time"
          className="blended"
          value={formatTimeInput(startDate)}
          onChange={handleStartTimeChange}
        />
        <span className={styles.separator}>→</span>
        <input
          type="time"
          className="blended"
          value={formatTimeInput(endDate)}
          onChange={handleEndTimeChange}
        />
      </div>
      <hr />
      <textarea
        placeholder="Description (optional)"
        className="blended"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={3}
      />
      <hr />
      <div className={styles.eventTypesSection}>
        {groups.length > 0 && (
          <>
            <div className={styles.sectionHeader}>Groups</div>
            {groups.map((group) => (
              <div
                key={`group-${group.id}`}
                className={`${styles.eventTypeBox} ${
                  selectedEventType?.id === group.id &&
                  selectedEventType?.type === "group"
                    ? styles.selected
                    : ""
                }`}
                onClick={() => setSelectedEventType(group)}
              >
                <div
                  className={styles.colorIndicator}
                  style={{ backgroundColor: group.color }}
                />
                <span className={styles.eventTypeName}>{group.name}</span>
              </div>
            ))}
          </>
        )}

        {eventTypes.length > 0 && (
          <>
            <div className={styles.sectionHeader}>Event Types</div>
            {eventTypes.map((eventType) => (
              <div
                key={`type-${eventType.id}`}
                className={`${styles.eventTypeBox} ${
                  selectedEventType?.id === eventType.id &&
                  selectedEventType?.type === "eventType"
                    ? styles.selected
                    : ""
                }`}
                onClick={() => setSelectedEventType(eventType)}
              >
                <div
                  className={styles.colorIndicator}
                  style={{ backgroundColor: eventType.color }}
                />
                <span className={styles.eventTypeName}>{eventType.name}</span>
              </div>
            ))}
          </>
        )}

        {!isCreatingNew ? (
          <button
            className={styles.addNewButton}
            onClick={() => setIsCreatingNew(true)}
          >
            + New Type
          </button>
        ) : (
          <div className={styles.newEventTypeForm}>
            <input
              type="text"
              className={styles.newTypeInput}
              placeholder="Event type name"
              value={newEventTypeName}
              onChange={(e) => setNewEventTypeName(e.target.value)}
              autoFocus
            />
            <div className={styles.colorPickerRow}>
              {DEFAULT_COLORS.map((color) => (
                <div
                  key={color}
                  className={`${styles.colorOption} ${
                    newEventTypeColor === color ? styles.selectedColor : ""
                  }`}
                  style={{ backgroundColor: color }}
                  onClick={() => setNewEventTypeColor(color)}
                />
              ))}
            </div>
            <div className={styles.formActions}>
              <button
                className={styles.cancelButton}
                onClick={() => {
                  setIsCreatingNew(false);
                  setNewEventTypeName("");
                  setNewEventTypeColor(DEFAULT_COLORS[0]);
                }}
              >
                Cancel
              </button>
              <button
                className={styles.createButton}
                onClick={handleCreateEventType}
                disabled={!newEventTypeName.trim()}
              >
                Create
              </button>
            </div>
          </div>
        )}
      </div>
      <div className={styles.mainActions}>
        <button
          className={`${styles.mainCancelButton} full-width`}
          onClick={handleCancel}
        >
          Cancel
        </button>
        <button
          className={`${styles.saveButton} full-width`}
          onClick={handleSave}
          disabled={!title.trim() || !selectedEventType}
        >
          Save Event
        </button>
      </div>
    </div>
  );
}
