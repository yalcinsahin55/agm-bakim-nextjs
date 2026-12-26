"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export default function SessionActivityTracker() {
  const pathname = usePathname() || "/";

  useEffect(() => {
    if (pathname === "/login") return;

    const send = (kind: "view" | "heartbeat") => {
      if (document.visibilityState !== "visible") return;
      void fetch("/api/session/activity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, ...(kind === "view" ? { pathname } : {}) }),
        keepalive: true,
      }).catch(() => {});
    };

    send("view");
    const timer = window.setInterval(() => send("heartbeat"), 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") send("heartbeat");
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pathname]);

  return null;
}
