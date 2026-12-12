/** Focuses (or clicks) the "add" control a panel just opened, marked with data-quick="<kind>". */
export function focusQuick(kind: "task" | "habit" | "group" | "friend") {
  setTimeout(() => {
    const el = document.querySelector<HTMLElement>(`[data-quick="${kind}"]`);
    if (!el) return;
    if (kind === "habit") el.click();
    else el.focus();
  }, 120);
}
