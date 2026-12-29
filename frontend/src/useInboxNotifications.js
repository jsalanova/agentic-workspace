import { useEffect, useRef, useState } from "react";

const preference = "inbox-notifications";
const supported = typeof window.Notification === "function" && window.isSecureContext;
const labels = {
  BLOCKED: "Subtask blocked",
  IN_REVIEW: "Subtask ready for review",
  DRAFT: "Draft ready for review",
  VERIFY: "Verification failed",
};

export default function useInboxNotifications({ overview, waiting }) {
  const [enabled, setEnabled] = useState(() => supported && Notification.permission === "granted" && localStorage.getItem(preference) === "on");
  const [message, setMessage] = useState("");
  const previous = useRef(null);

  const change = (on) => {
    localStorage.setItem(preference, on ? "on" : "off");
    setEnabled(on);
  };
  const toggle = async () => {
    setMessage("");
    if (enabled) return change(false);
    try {
      const permission = await Notification.requestPermission();
      if (permission === "granted") change(true);
      else setMessage(permission === "denied" ? "Allow notifications in your browser’s site settings." : "Permission not granted. Notifications remain off.");
    } catch (e) {
      setMessage(`Could not enable notifications: ${e.message}`);
    }
  };

  useEffect(() => {
    if (!overview) return;
    const items = [
      ...waiting.map((a) => ({ key: `terminal:${a.key}`, label: "Terminal needs your input" })),
      ...overview.inbox.map((i) => ({ key: `${i.kind}:${i.id}`, label: labels[i.kind] })),
    ];
    // Establish a baseline on load; never replay old items when notifications are enabled.
    const before = previous.current;
    previous.current = new Set(items.map((i) => i.key));
    if (!enabled || !before || document.hasFocus()) return;
    const added = items.filter((i) => !before.has(i.key));
    if (!added.length) return;
    try {
      const notice = new Notification("Agentic Workspace", {
        body: added.length === 1 ? added[0].label : `${added.length} new inbox items`,
        tag: "workspace-inbox",
      });
      notice.onclick = () => { notice.close(); window.focus(); window.location.hash = "/inbox"; };
      notice.onerror = () => setMessage("The browser could not display a notification. Check your notification settings.");
    } catch (e) {
      change(false);
      setMessage(`Notifications disabled: ${e.message}`);
    }
  }, [enabled, overview, waiting]);

  return { supported, enabled, toggle, message: supported ? message : "Desktop notifications are unavailable in this browser." };
}
