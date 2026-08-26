"use client";

import { useState } from "react";
import AuditForm from "@/components/AuditForm";
import AuditResults from "@/components/AuditResults";
import type { AuditResult } from "@/lib/types";

export default function DashboardPage() {
  const [result, setResult] = useState<AuditResult | null>(null);

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      {!result && (
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Local SEO audit</h1>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-neutral-400">
            Pulls the live map pack, crawls your actual page, sweeps directories for NAP
            consistency, and turns all of it into a ranked action plan with copy you can paste.
            Everything runs on this machine and is stored in a local SQLite file.
          </p>
        </div>
      )}

      <div className="space-y-8">
        <AuditForm onResult={setResult} />
        {result && <AuditResults result={result} />}
      </div>
    </main>
  );
}
