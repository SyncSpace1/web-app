import { Tab, Tabs, TabPanel } from "@mui/material";
import { useState } from "react";
import styles from "@/components/tasks.module.css";
import AddEvent from "./addEvent";
import React from "react";
import { useUserEvents } from "../hooks/useUserEvents";

export default function Tasks({ userId }) {
  const { tasks, loading } = useUserEvents(userId);
  const [value, setValue] = useState("scheduled");
  const [add, setAdd] = useState(false);

  const handleDragStart = (e, task) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("taskId", task.id);
    e.dataTransfer.setData("taskData", JSON.stringify(task));
  };

  if (loading) return <div className={styles.container}>Loading tasks...</div>;

  return (
    <>
      <div className={styles.container}>
        <h2>Tasks</h2>
        <Tabs
          value={value}
          variant="fullWidth"
          indicatorColor="primary"
          textColor="inherit"
          onChange={(e, value) => {
            setValue(value);
          }}
        >
          <Tab label="Scheduled" value="scheduled" />
          <Tab label="Unscheduled" value="unscheduled" />
        </Tabs>
        <div className={styles.taskList}>
          {tasks.length === 0 ? (
            <p className={styles.emptyState}>No tasks yet</p>
          ) : (
            tasks.map((task) => (
              <div
                key={task.id}
                draggable
                onDragStart={(e) => handleDragStart(e, task)}
                className={styles.taskItem}
              >
                <div className={styles.taskTitle}>{task.title}</div>
                {task.description && (
                  <div className={styles.taskDescription}>
                    {task.description}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        <button
          className="full-width"
          onClick={() => {
            setAdd(true);
          }}
        >
          Add Task/Event
        </button>
      </div>
      {add ? <AddEvent setAdd={setAdd} /> : null}
    </>
  );
}
