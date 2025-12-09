import { useEffect, useState } from "react";
import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { auth, googleProvider } from "../../firebaseConfig";
import { collection, addDoc } from "firebase/firestore";
import { db } from "../../firebaseConfig";
import Calendar from "../components/calendar";
import Tasks from "../components/tasks";
import EventForm from "../components/EventForm";
import styles from "@/styles/Home.module.css";

export default function Home() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedTimeRange, setSelectedTimeRange] = useState(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error("Sign-in error", err);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error("Sign-out error", err);
    }
  };

  const handleTimeSelection = (timeRange) => {
    setSelectedTimeRange(timeRange);
  };

  const handleSaveEvent = async (eventData) => {
    if (!user) return;

    try {
      const eventsRef = collection(db, "users", user.uid, "events");
      await addDoc(eventsRef, {
        ...eventData,
        start: eventData.start,
        end: eventData.end,
        createdAt: new Date(),
      });
      setSelectedTimeRange(null);
    } catch (err) {
      console.error("Error saving event:", err);
    }
  };

  const handleCancelEvent = () => {
    setSelectedTimeRange(null);
  };

  if (loading) return <div style={{ padding: 24 }}>Loading...</div>;

  if (!user) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 32,
          textAlign: "center",
          flexDirection: "column",
          gap: 16,
        }}
      >
        <h1>Welcome to SyncSpace</h1>
        <p>
          Stay organized with your week view calendar. Sign in to get started.
        </p>
        <button
          onClick={handleSignIn}
          style={{
            padding: "10px 18px",
            fontSize: 16,
            cursor: "pointer",
          }}
        >
          Sign in with Google
        </button>
      </div>
    );
  }

  return (
    <div className={styles.mainContainer}>
      <Calendar userId={user.uid} onTimeSelection={handleTimeSelection} />
      {selectedTimeRange ? (
        <EventForm
          start={selectedTimeRange.start}
          end={selectedTimeRange.end}
          onSave={handleSaveEvent}
          onCancel={handleCancelEvent}
        />
      ) : (
        <Tasks userId={user.uid} />
      )}
    </div>
  );
}
