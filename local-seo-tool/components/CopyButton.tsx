"use client";

import { useState } from "react";

interface Props {
  value: string;
  label?: string;
  className?: string;
}

/** Copy-to-clipboard with a plain-DOM fallback for non-secure contexts. */
export default function CopyButton({ value, label = "Copy", className = "" }: Props) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button
      onClick={copy}
      className={`shrink-0 rounded-md border border-ink-line px-2.5 py-1 text-xs text-neutral-300 transition hover:bg-white/5 hover:text-white ${className}`}
    >
      {copied ? "Copied" : label}
    </button>
  );
}
