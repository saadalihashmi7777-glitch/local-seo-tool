import { deleteAudit, getAudit } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Next 15 hands route params to the handler as a promise.
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const audit = getAudit(id);
  if (!audit) return Response.json({ error: "Audit not found." }, { status: 404 });
  return Response.json({ audit });
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  const deleted = deleteAudit(id);
  if (!deleted) return Response.json({ error: "Audit not found." }, { status: 404 });
  return Response.json({ deleted: true });
}
