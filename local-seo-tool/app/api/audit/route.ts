import { runAudit, validateInput } from "@/lib/audit";
import type { AuditEvent } from "@/lib/types";

// Native modules (better-sqlite3) and long-running work — Node runtime only.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Streams the audit as server-sent events.
 *
 * A full run takes 20–60 seconds across four external services. Returning one
 * JSON blob at the end means a minute of blank screen and no way to tell a slow
 * run from a hung one, so each stage reports as it completes and the final
 * event carries the result.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }

  const validated = validateInput(body);
  if ("error" in validated) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;

      const send = (event: AuditEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        const result = await runAudit({
          input: validated.input,
          onProgress: (step, message) => send({ type: "progress", step, message }),
          onWarning: (message) => send({ type: "warning", message }),
        });
        send({ type: "result", data: result });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[audit] run failed:", message);
        send({ type: "error", message });
      } finally {
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Stops proxies (and `next start` behind one) from buffering the stream.
      "X-Accel-Buffering": "no",
    },
  });
}
