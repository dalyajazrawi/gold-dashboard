"use client";

import { useEffect, useRef, useState } from "react";
import { diffHits, type HitAlert, type HitSnapshot } from "@/lib/alerts";
import { playHits, suspendAudio, unlockAudio } from "@/lib/chime";
import { formatPrice } from "@/lib/format";
import { signalReason, useI18n } from "@/lib/i18n";
import type { Signal } from "@/lib/market/types";

const STORAGE_KEY = "sikka-sound";

function snapshot(signal: Signal): HitSnapshot {
  return {
    id: signal.id,
    tpHit: signal.tpHit,
    stopHit: signal.status === "stopped" || signal.stoppedLater,
    extended: Boolean(signal.extended) && signal.extensionExit === undefined,
  };
}

function alertText(alert: HitAlert, signal: Signal, t: ReturnType<typeof useI18n>["t"], lang: "ar" | "en") {
  const side = signal.direction === "buy" ? t.buy : t.sell;
  const session = t.sessions[signal.session];
  if (alert.kind === "entry") return signalReason(signal, lang);
  if (alert.kind === "stop") return `✕ ${t.stopReached} — ${side} ${session}`;
  if (alert.kind === "extend") return `${t.extendBanner} ${formatPrice(signal.targets[3]?.price)}`;
  return `✅ ${t.tp} ${alert.targetIndex + 1} ${t.targetReached} — ${side} ${session}`;
}

export function useSignalAlerts(signals: Signal[] | null) {
  const { t, lang } = useI18n();
  const seen = useRef<HitSnapshot[] | null>(null);
  const [wanted, setWanted] = useState(false);
  const [live, setLive] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const toastId = useRef(0);
  const liveRef = useRef(false);
  liveRef.current = live;

  useEffect(() => {
    setWanted(window.localStorage.getItem(STORAGE_KEY) === "on");
  }, []);

  useEffect(() => {
    if (!wanted || live) return;
    const unlock = () => {
      void unlockAudio().then((ok) => {
        if (ok) setLive(true);
      });
    };
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, [wanted, live]);

  useEffect(() => {
    if (!signals) return;
    const current = signals.map(snapshot);
    const { alerts, next } = diffHits(seen.current, current);
    seen.current = next;
    if (!alerts.length) return;
    const audible = wanted ? alerts : alerts.filter((alert) => alert.kind === "extend");
    if (!audible.length) return;
    if (wanted && liveRef.current) {
      playHits(audible.map((alert) => (alert.kind === "stop" ? "stop" : "target")));
    }
    const shown = wanted ? audible : audible.filter((alert) => alert.kind === "extend");
    const byId = new Map(signals.map((signal) => [signal.id, signal]));
    const fresh = shown.flatMap((alert) => {
      const signal = byId.get(alert.id);
      if (!signal) return [];
      toastId.current += 1;
      return [{ id: toastId.current, text: alertText(alert, signal, t, lang) }];
    });
    if (!fresh.length) return;
    setToasts((items) => [...items, ...fresh].slice(-4));
    const ids = new Set(fresh.map((item) => item.id));
    window.setTimeout(() => {
      setToasts((items) => items.filter((item) => !ids.has(item.id)));
    }, 4500);
  }, [signals, wanted, t, lang]);

  const toggleSound = () => {
    if (live) {
      suspendAudio();
      window.localStorage.setItem(STORAGE_KEY, "off");
      setWanted(false);
      setLive(false);
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, "on");
    setWanted(true);
    void unlockAudio().then((ok) => {
      if (ok) setLive(true);
    });
  };

  return { live, toggleSound, toasts };
}

export function AlertToasts({ toasts }: { toasts: { id: number; text: string }[] }) {
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2 px-3" style={{ bottom: "max(1.5rem, env(safe-area-inset-bottom))" }} aria-live="polite">
      {toasts.map((toast) => (
        <p key={toast.id} className="max-w-md rounded-full border border-border bg-card px-4 py-2 text-sm shadow-lg" role="status">
          {toast.text}
        </p>
      ))}
    </div>
  );
}
