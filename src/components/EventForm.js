import React, { useState } from "react";
import styles from "./EventForm.module.css";

export default function EventForm({ start, end, onSave, onCancel }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState(start.toISOString().slice(0, 16));
  const [endDate, setEndDate] = useState(end.toISOString().slice(0, 16));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!title.trim()) return;

    onSave({
      title: title.trim(),
      description: description.trim(),
      start: new Date(startDate),
      end: new Date(endDate),
    });
  };

  return (
    <div className={styles.eventForm}>
      <h2>Create Event</h2>
      <form onSubmit={handleSubmit}>
        <div className={styles.formGroup}>
          <label htmlFor="title">Title *</label>
          <input
            id="title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Event title"
            required
            autoFocus
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="description">Description</label>
          <textarea
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add description (optional)"
            rows={4}
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="startDate">Start</label>
          <input
            id="startDate"
            type="datetime-local"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            required
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="endDate">End</label>
          <input
            id="endDate"
            type="datetime-local"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            required
          />
        </div>

        <div className={styles.formActions}>
          <button type="button" onClick={onCancel} className={styles.btnCancel}>
            Cancel
          </button>
          <button type="submit" className={styles.btnSave}>
            Save Event
          </button>
        </div>
      </form>
    </div>
  );
}
