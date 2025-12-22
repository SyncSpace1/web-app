import React, { useMemo, useRef, useEffect, useState } from "react";
import styles from "./calendar.module.css";
import { useUserEvents } from "@/hooks/useUserEvents";
import AddEvent from "./addEvent";

const getMonthDays = (year, month) => {
  const date = new Date(year, month, 1);
  const days = [];
  while (date.getMonth() === month) {
    days.push(new Date(date));
    date.setDate(date.getDate() + 1);
  }
  return days;
};

const getCurrentMonthInfo = () => {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth(),
    date: now.getDate(),
  };
};

export default function Calendar({
  userId,
  selectedTimeRange,
  setSelectedTimeRange,
}) {
  const [visibleDateRange, setVisibleDateRange] = useState(null);
  const { events, loading, updateEventDates } = useUserEvents(
    userId,
    visibleDateRange
  );
  const { year, month } = getCurrentMonthInfo();
  const [visibleMonths, setVisibleMonths] = useState(() => {
    return [
      {
        year: month === 0 ? year - 1 : year,
        month: month === 0 ? 11 : month - 1,
      },
      { year, month },
      {
        year: month === 11 ? year + 1 : year,
        month: month === 11 ? 0 : month + 1,
      },
    ];
  });
  const [lastScrollLeft, setLastScrollLeft] = useState(0);
  const [visibleDays, setVisibleDays] = useState([]);
  const dayWidth = 200; // match the CSS min-width

  const containerRef = useRef(null);
  const currentDayRef = useRef(null);
  const observerRef = useRef(null);
  const observedElements = useRef(new Set()); // Track which elements are observed
  const calendarGridRef = useRef(null);
  const [isSelecting, setIsSelecting] = useState(false);

  const allDays = useMemo(() => {
    return visibleMonths
      .map(({ year, month }) => getMonthDays(year, month))
      .flat();
  }, [visibleMonths]);

  const onScroll = (e) => {
    const container = e.target;
    const { scrollLeft, scrollWidth, clientWidth } = container;
    setLastScrollLeft(scrollLeft);

    if (scrollLeft < clientWidth * 0.2) {
      const firstMonth = visibleMonths[0];
      const newMonth =
        firstMonth.month === 0
          ? { year: firstMonth.year - 1, month: 11 }
          : { year: firstMonth.year, month: firstMonth.month - 1 };

      // Get days in the new month for scroll adjustment
      const daysInNewMonth = getMonthDays(newMonth.year, newMonth.month).length;

      setVisibleMonths((prev) => {
        // Adjust scroll after state update
        requestAnimationFrame(() => {
          if (containerRef.current) {
            containerRef.current.scrollLeft =
              lastScrollLeft + daysInNewMonth * dayWidth;
          }
        });
        return [newMonth, ...prev];
      });
    } else if (scrollLeft > scrollWidth - clientWidth * 1.2) {
      const lastMonth = visibleMonths[visibleMonths.length - 1];
      const newMonth =
        lastMonth.month === 11
          ? { year: lastMonth.year + 1, month: 0 }
          : { year: lastMonth.year, month: lastMonth.month + 1 };

      setVisibleMonths((prev) => [...prev, newMonth]);
    }
  };

  const setContainerRef = (element) => {
    if (element) {
      containerRef.current = element;
      observerRef.current = new IntersectionObserver(
        (entries) => {
          setVisibleDays((prev) => {
            const updated = new Set(prev);
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                updated.add(entry.target.dataset.date);
              } else {
                updated.delete(entry.target.dataset.date);
              }
            });
            // Sort the dates before returning
            return Array.from(updated).sort(
              (a, b) => new Date(a) - new Date(b)
            );
          });
        },
        {
          root: element,
          threshold: 0.1,
        }
      );
    }
  };

  useEffect(() => {
    if (observerRef.current && observedElements.current.size > 0) {
      observerRef.current.disconnect();

      observedElements.current.forEach((el) => {
        if (el && el.isConnected) {
          observerRef.current.observe(el);
        }
      });
    }
  }, [allDays]);

  // Cleanup observer on unmount
  useEffect(() => {
    return () => {
      observerRef.current?.disconnect();
      observedElements.current.clear();
    };
  }, []);

  // Get first visible day's month for title
  const visibleMonth = useMemo(() => {
    if (visibleDays.length === 0) return null;

    const firstVisibleDate = new Date(visibleDays[0]);
    return firstVisibleDate.toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    });
  }, [visibleDays]);

  useEffect(() => {
    if (currentDayRef.current) {
      currentDayRef.current.scrollIntoView({
        block: "center",
        inline: "center",
      });
    }
  }, [currentDayRef]);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (calendarGridRef.current) {
      calendarGridRef.current.style.backgroundColor = "rgba(239, 35, 60, 0.05)";
    }
  };

  const handleDragLeave = (e) => {
    if (e.target === calendarGridRef.current) {
      calendarGridRef.current.style.backgroundColor = "";
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    if (calendarGridRef.current) {
      calendarGridRef.current.style.backgroundColor = "";
    }

    const taskId = e.dataTransfer.getData("taskId");

    const rect = calendarGridRef.current.getBoundingClientRect();
    const x =
      e.clientX - rect.left + calendarGridRef.current.parentElement.scrollLeft;
    const dayIndex = Math.floor(x / 200);

    if (dayIndex >= 0 && dayIndex < allDays.length) {
      const droppedDay = allDays[dayIndex];
      const start = new Date(droppedDay);
      start.setHours(9, 0, 0, 0);
      const end = new Date(start);
      end.setHours(10, 0, 0, 0);

      updateEventDates(taskId, start, end);
    }
  };

  // Track visible date range based on visibleDays
  useEffect(() => {
    if (visibleDays.length > 0) {
      const sortedDays = visibleDays
        .map((dateStr) => new Date(dateStr))
        .sort((a, b) => a - b);

      setVisibleDateRange({
        start: sortedDays[0],
        end: sortedDays[sortedDays.length - 1],
      });
    }
  }, [visibleDays]);

  if (loading) return <div style={{ padding: 24 }}>Loading calendar...</div>;

  return (
    <div className={styles.calendar}>
      <h1>{visibleMonth}</h1>
      <div
        className={styles.calendarContainer}
        ref={setContainerRef}
        onScroll={onScroll}
      >
        <div className={styles.timeColumn}>
          <div className={styles.dayHeader}>EST</div>
          <div className={styles.time}>
            <span>1AM</span>
            <span>2AM</span>
            <span>3AM</span>
            <span>4AM</span>
            <span>5AM</span>
            <span>6AM</span>
            <span>7AM</span>
            <span>8AM</span>
            <span>9AM</span>
            <span>10AM</span>
            <span>11AM</span>
            <span>12PM</span>
            <span>1PM</span>
            <span>2PM</span>
            <span>3PM</span>
            <span>4PM</span>
            <span>5PM</span>
            <span>6PM</span>
            <span>7PM</span>
            <span>8PM</span>
            <span>9PM</span>
            <span>10PM</span>
            <span>11PM</span>
          </div>
        </div>
        <div
          className={styles.calendarGrid}
          ref={calendarGridRef}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {allDays.map((day, index) => {
            const isCurrentDay =
              day.getDate() === getCurrentMonthInfo().date &&
              day.getMonth() === getCurrentMonthInfo().month &&
              day.getFullYear() === getCurrentMonthInfo().year;

            // Get events for this day from Map using date key
            const dateKey = day.toISOString().split("T")[0];
            const dayEvents = events[dateKey] || [];

            return (
              <div
                key={day.toISOString()}
                ref={(el) => {
                  if (el) {
                    el.dataset.date = day.toISOString();
                    if (isCurrentDay) {
                      currentDayRef.current = el;
                    }
                    // Only observe if not already observed
                    if (!observedElements.current.has(el)) {
                      observedElements.current.add(el);
                      observerRef.current?.observe(el);
                    }
                  }
                }}
                className={styles.dayColumn}
              >
                <div
                  className={`${styles.dayHeader} ${
                    isCurrentDay ? styles.active : null
                  }`}
                >
                  {day.toLocaleDateString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  })}
                </div>
                {Array.apply(null, { length: 24 }).map((_, hourIndex) => {
                  return (
                    <div
                      key={`${day.toISOString()}T${hourIndex}`}
                      className={styles.hour}
                    >
                      <div
                        onMouseDown={() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 0);
                          const end = new Date(day);
                          end.setHours(hourIndex, 15);
                          setSelectedTimeRange([
                            start.getTime(),
                            end.getTime(),
                          ]);
                          setIsSelecting(true);
                        }}
                        onMouseEnter={() => {
                          const temp = new Date(day);
                          temp.setHours(hourIndex, 15);
                          if (
                            isSelecting &&
                            selectedTimeRange[0] &&
                            selectedTimeRange[0] < temp.getTime()
                          ) {
                            setSelectedTimeRange((prev) => {
                              return [prev[0], temp.getTime()];
                            });
                          }
                        }}
                        className={(() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 0);
                          const end = new Date(day);
                          end.setHours(hourIndex, 15);
                          return start.getTime() >= selectedTimeRange[0] &&
                            end.getTime() <= selectedTimeRange[1]
                            ? styles.selectedTime
                            : null;
                        })()}
                        onMouseUp={() => {
                          if (selectedTimeRange[0] && selectedTimeRange[1]) {
                            setIsSelecting(false);
                          }
                        }}
                      ></div>
                      <div
                        onMouseDown={() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 15);
                          const end = new Date(day);
                          end.setHours(hourIndex, 30);
                          setSelectedTimeRange([
                            start.getTime(),
                            end.getTime(),
                          ]);
                          setIsSelecting(true);
                        }}
                        onMouseEnter={() => {
                          const temp = new Date(day);
                          temp.setHours(hourIndex, 30);
                          if (
                            isSelecting &&
                            selectedTimeRange[0] &&
                            selectedTimeRange[0] < temp.getTime()
                          ) {
                            setSelectedTimeRange((prev) => {
                              return [prev[0], temp.getTime()];
                            });
                          }
                        }}
                        className={(() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 15);
                          const end = new Date(day);
                          end.setHours(hourIndex, 30);
                          return start.getTime() >= selectedTimeRange[0] &&
                            end.getTime() <= selectedTimeRange[1]
                            ? styles.selectedTime
                            : null;
                        })()}
                        onMouseUp={() => {
                          if (selectedTimeRange[0] && selectedTimeRange[1]) {
                            setIsSelecting(false);
                          }
                        }}
                      ></div>
                      <div
                        onMouseDown={() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 30);
                          const end = new Date(day);
                          end.setHours(hourIndex, 45);
                          setSelectedTimeRange([
                            start.getTime(),
                            end.getTime(),
                          ]);
                          setIsSelecting(true);
                        }}
                        onMouseEnter={() => {
                          const temp = new Date(day);
                          temp.setHours(hourIndex, 45);
                          if (
                            isSelecting &&
                            selectedTimeRange[0] &&
                            selectedTimeRange[0] < temp.getTime()
                          ) {
                            setSelectedTimeRange((prev) => {
                              return [prev[0], temp.getTime()];
                            });
                          }
                        }}
                        className={(() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 30);
                          const end = new Date(day);
                          end.setHours(hourIndex, 45);
                          return start.getTime() >= selectedTimeRange[0] &&
                            end.getTime() <= selectedTimeRange[1]
                            ? styles.selectedTime
                            : null;
                        })()}
                        onMouseUp={() => {
                          if (selectedTimeRange[0] && selectedTimeRange[1]) {
                            setIsSelecting(false);
                          }
                        }}
                      ></div>
                      <div
                        onMouseDown={() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 45);
                          const end = new Date(day);
                          end.setHours(hourIndex + 1, 0);
                          setSelectedTimeRange([
                            start.getTime(),
                            end.getTime(),
                          ]);
                          setIsSelecting(true);
                        }}
                        onMouseEnter={() => {
                          const temp = new Date(day);
                          temp.setHours(hourIndex + 1, 0);
                          if (
                            isSelecting &&
                            selectedTimeRange[0] &&
                            selectedTimeRange[0] < temp.getTime()
                          ) {
                            setSelectedTimeRange((prev) => {
                              return [prev[0], temp.getTime()];
                            });
                          }
                        }}
                        className={(() => {
                          const start = new Date(day);
                          start.setHours(hourIndex, 45);
                          const end = new Date(day);
                          end.setHours(hourIndex + 1, 0);
                          return start.getTime() >= selectedTimeRange[0] &&
                            end.getTime() <= selectedTimeRange[1]
                            ? styles.selectedTime
                            : null;
                        })()}
                        onMouseUp={() => {
                          if (selectedTimeRange[0] && selectedTimeRange[1]) {
                            setIsSelecting(false);
                          }
                        }}
                      ></div>
                    </div>
                  );
                })}
                {dayEvents.map((dayEvent) => {
                  const startDate = new Date(dayEvent.start);
                  const endDate = new Date(dayEvent.end);
                  const startPosition =
                    startDate.getHours() * 60 + startDate.getMinutes() + 35;
                  const height = Math.round(
                    Math.abs(endDate.getTime() - startDate.getTime()) /
                      (1000 * 60)
                  );
                  return (
                    <div
                      key={dayEvent.id}
                      className={styles.eventBlock}
                      style={{
                        top: startPosition,
                        height: height,
                        backgroundColor: dayEvent.color,
                      }}
                    >
                      {dayEvent.title}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
