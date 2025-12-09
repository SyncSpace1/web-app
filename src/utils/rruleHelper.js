import { RRule, rrulestr } from "rrule";

/**
 * Expand recurring events based on RRule
 * @param {Object} event - Event object with recurrence property (RRule string)
 * @param {Date} startDate - Start date for expansion range
 * @param {Date} endDate - End date for expansion range
 * @returns {Array} Array of expanded event instances
 */
export function expandRecurringEvent(event, startDate, endDate) {
  if (!event.recurrence) {
    return [event];
  }

  try {
    // Parse the RRule string with dtstart
    const rruleString = event.recurrence.includes("DTSTART")
      ? event.recurrence
      : `DTSTART:${
          event.start.toDate().toISOString().replace(/[-:]/g, "").split(".")[0]
        }Z\n${event.recurrence}`;

    const rrule = rrulestr(rruleString, { dtstart: event.start.toDate() });

    // Get all occurrences within the date range
    const occurrences = rrule.between(startDate, endDate, true);

    // Create an event instance for each occurrence
    return occurrences.map((date, index) => {
      const duration = event.end.toDate() - event.start.toDate();
      const endOccurrence = new Date(date.getTime() + duration);

      return {
        ...event,
        id: `${event.id}_${index}`,
        start: date.toISOString(),
        end: endOccurrence.toISOString(),
        isRecurringInstance: true,
        originalId: event.id,
      };
    });
  } catch (err) {
    console.error("Error expanding recurring event:", err, event.recurrence);
    return [event];
  }
}

/**
 * Get RRule object from event
 * @param {Object} event - Event object with recurrence property (RRule string)
 * @returns {RRule|null} RRule instance or null
 */
export function getRRuleFromEvent(event) {
  if (!event.recurrence) return null;

  try {
    const rruleString = event.recurrence.includes("DTSTART")
      ? event.recurrence
      : `DTSTART:${
          new Date(event.start).toISOString().replace(/[-:]/g, "").split(".")[0]
        }Z\n${event.recurrence}`;

    return rrulestr(rruleString, { dtstart: new Date(event.start) });
  } catch (err) {
    console.error("Error creating RRule:", err);
    return null;
  }
}

/**
 * Create RRule config from frequency and options
 * @param {string} frequency - DAILY, WEEKLY, MONTHLY, YEARLY
 * @param {Object} options - Additional RRule options
 * @returns {Object} RRule configuration object
 */
export function createRRuleConfig(frequency, options = {}) {
  const freqMap = {
    DAILY: RRule.DAILY,
    WEEKLY: RRule.WEEKLY,
    MONTHLY: RRule.MONTHLY,
    YEARLY: RRule.YEARLY,
  };

  return {
    freq: freqMap[frequency] || RRule.WEEKLY,
    interval: options.interval || 1,
    byweekday: options.byweekday || undefined,
    bymonthday: options.bymonthday || undefined,
    count: options.count || undefined,
    until: options.until ? new Date(options.until) : undefined,
    ...options,
  };
}

/**
 * Format RRule for display
 * @param {Object} rrule - RRule configuration object
 * @returns {string} Human-readable RRule string
 */
export function formatRRuleForDisplay(rrule) {
  if (!rrule) return "No recurrence";

  const freqNames = {
    [RRule.DAILY]: "Daily",
    [RRule.WEEKLY]: "Weekly",
    [RRule.MONTHLY]: "Monthly",
    [RRule.YEARLY]: "Yearly",
  };

  const freq = freqNames[rrule.freq] || "Unknown";
  const interval = rrule.interval > 1 ? ` every ${rrule.interval}` : "";

  if (rrule.until) {
    const until = new Date(rrule.until).toLocaleDateString();
    return `${freq}${interval} until ${until}`;
  } else if (rrule.count) {
    return `${freq}${interval} (${rrule.count} times)`;
  }

  return `${freq}${interval} (ongoing)`;
}

/**
 * Check if an event is recurring
 * @param {Object} event - Event object
 * @returns {boolean} True if event has recurrence rule
 */
export function isRecurringEvent(event) {
  return !!(event.recurrence && event.recurrence.trim().length > 0);
}

/**
 * Get next occurrence of a recurring event
 * @param {Object} event - Event object with rrule
 * @param {Date} afterDate - Get occurrence after this date
 * @returns {Date|null} Next occurrence date
 */
export function getNextOccurrence(event, afterDate = new Date()) {
  const rrule = getRRuleFromEvent(event);
  if (!rrule) return null;

  const next = rrule.after(afterDate, true);
  return next;
}
