"use client";

import { useEffect, useRef, useState } from "react";
import type { AuditEvent, AuditResult, BusinessInput } from "@/lib/types";

const STORAGE_KEY = "local-seo-tool:last-input";

const EMPTY: BusinessInput = {
  name: "",
  street: "",
  city: "",
  state: "",
  postalCode: "",
  phone: "",
  website: "",
  category: "",
  services: [],
  hours: "",
  keyword: "",
};

interface Props {
  onResult: (result: AuditResult) => void;
}

interface ProgressLine {
  step: string;
  message: string;
  kind: "progress" | "warning";
}

export default function AuditForm({ onResult }: Props) {
  const [form, setForm] = useState<BusinessInput>(EMPTY);
  const [servicesText, setServicesText] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<ProgressLine[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // A personal tool should not make you retype your own address every time.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as BusinessInput;
        setForm({ ...EMPTY, ...parsed });
        setServicesText((parsed.services ?? []).join(", "));
      }
    } catch {
      /* storage unavailable or corrupt — start from a blank form */
    }
  }, []);

  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const set = <K extends keyof BusinessInput>(key: K, value: BusinessInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setLines((current) => [
      ...current,
      { step: "cancelled", message: "Run cancelled.", kind: "warning" },
    ]);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLines([]);
    setElapsed(0);

    const services = servicesText
      .split(",")
      .map((service) => service.trim())
      .filter(Boolean);
    const payload = { ...form, services };

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* not important enough to interrupt the run */
    }

    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const problem = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(problem?.error ?? `Request failed (${response.status}).`);
        setRunning(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // Minimal SSE reader: frames are separated by a blank line, and a frame
      // can arrive split across chunks, so keep the remainder in the buffer.
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;

          let event: AuditEvent;
          try {
            event = JSON.parse(line.slice(6)) as AuditEvent;
          } catch {
            continue;
          }

          if (event.type === "progress") {
            setLines((current) => [
              ...current,
              { step: event.step, message: event.message, kind: "progress" },
            ]);
          } else if (event.type === "warning") {
            setLines((current) => [
              ...current,
              { step: "warning", message: event.message, kind: "warning" },
            ]);
          } else if (event.type === "error") {
            setError(event.message);
          } else if (event.type === "result") {
            onResult(event.data);
          }
        }
      }
    } catch (caught) {
      if ((caught as Error).name !== "AbortError") {
        setError(caught instanceof Error ? caught.message : "The audit failed to run.");
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  return (
    <form onSubmit={submit} className="rounded-2xl border border-ink-line bg-ink-soft p-6">
      <h2 className="text-base font-semibold text-white">Run an audit</h2>
      <p className="mt-1 text-sm text-neutral-400">
        Name, location and keyword are required. Everything else sharpens the result — the website
        URL is what turns on the real on-page crawl.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <Field label="Business name" required span2>
          <input
            required
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Ironclad Plumbing"
            className={inputClass}
          />
        </Field>

        <Field label="Target keyword" required>
          <input
            required
            value={form.keyword}
            onChange={(e) => set("keyword", e.target.value)}
            placeholder="emergency plumber"
            className={inputClass}
          />
        </Field>

        <Field label="City" required>
          <input
            required
            value={form.city}
            onChange={(e) => set("city", e.target.value)}
            placeholder="Austin"
            className={inputClass}
          />
        </Field>

        <Field label="Street address">
          <input
            value={form.street ?? ""}
            onChange={(e) => set("street", e.target.value)}
            placeholder="1200 Congress Ave"
            className={inputClass}
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label="State">
            <input
              value={form.state ?? ""}
              onChange={(e) => set("state", e.target.value)}
              placeholder="TX"
              className={inputClass}
            />
          </Field>
          <Field label="ZIP">
            <input
              value={form.postalCode ?? ""}
              onChange={(e) => set("postalCode", e.target.value)}
              placeholder="78701"
              className={inputClass}
            />
          </Field>
        </div>

        <Field label="Phone" hint="Used for NAP consistency checks">
          <input
            value={form.phone ?? ""}
            onChange={(e) => set("phone", e.target.value)}
            placeholder="(512) 555-0142"
            className={inputClass}
          />
        </Field>

        <Field label="Website URL" hint="Enables the on-page crawl">
          <input
            value={form.website ?? ""}
            onChange={(e) => set("website", e.target.value)}
            placeholder="https://example.com/austin-plumbing"
            className={inputClass}
          />
        </Field>

        <Field label="Primary GMB category">
          <input
            value={form.category ?? ""}
            onChange={(e) => set("category", e.target.value)}
            placeholder="Plumber"
            className={inputClass}
          />
        </Field>

        <Field label="Opening hours" hint='e.g. "Mo-Fr 08:00-18:00, Sa 09:00-13:00" or "24/7"'>
          <input
            value={form.hours ?? ""}
            onChange={(e) => set("hours", e.target.value)}
            placeholder="Mo-Fr 08:00-18:00"
            className={inputClass}
          />
        </Field>

        <Field label="Services" hint="Comma separated — used for schema and page copy" span2>
          <input
            value={servicesText}
            onChange={(e) => setServicesText(e.target.value)}
            placeholder="Drain cleaning, Water heater repair, Burst pipe repair"
            className={inputClass}
          />
        </Field>
      </div>

      {error && (
        <p role="alert" className="mt-5 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </p>
      )}

      {lines.length > 0 && (
        <div className="mt-5 rounded-xl border border-ink-line bg-ink p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs uppercase tracking-wide text-neutral-500">Progress</span>
            {running && <span className="text-xs tabular-nums text-neutral-500">{elapsed}s</span>}
          </div>
          <ul className="space-y-1.5">
            {lines.map((line, index) => (
              <li
                key={index}
                className={`flex gap-2 text-sm ${
                  line.kind === "warning" ? "text-amber-300" : "text-neutral-300"
                }`}
              >
                <span aria-hidden className="text-neutral-600">
                  {line.kind === "warning" ? "!" : "·"}
                </span>
                <span>{line.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-6 flex items-center justify-between gap-3">
        <p className="text-xs text-neutral-500">
          A full run makes 3–4 external calls and usually takes 20–60 seconds.
        </p>
        <div className="flex gap-2">
          {running && (
            <button
              type="button"
              onClick={cancel}
              className="rounded-lg px-3 py-2 text-sm text-neutral-400 hover:text-white"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={running}
            className="rounded-lg bg-emerald-400 px-5 py-2 text-sm font-medium text-ink transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {running ? "Auditing…" : "Run audit"}
          </button>
        </div>
      </div>
    </form>
  );
}

const inputClass =
  "w-full rounded-lg border border-ink-line bg-ink px-3 py-2 text-sm text-white outline-none transition placeholder:text-neutral-600 focus:border-neutral-500";

function Field({
  label,
  hint,
  required,
  span2,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  span2?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={`block ${span2 ? "sm:col-span-2" : ""}`}>
      <span className="mb-1 flex items-baseline gap-2">
        <span className="text-xs uppercase tracking-wide text-neutral-500">
          {label}
          {required && <span className="ml-1 text-rose-400">*</span>}
        </span>
        {hint && <span className="text-xs text-neutral-600">{hint}</span>}
      </span>
      {children}
    </label>
  );
}
