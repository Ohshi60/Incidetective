import { desc, eq, sql } from "drizzle-orm";
import type {
  AIInvestigation,
  SavedInvestigation,
} from "../../shared/types/analysis.js";
import { db } from "../db/client.js";
import { investigations } from "../db/schema.js";

type Row = typeof investigations.$inferSelect;

/** Postgres returns "2026-01-01 10:00:00+00"; the API sends ISO strings. */
function toSaved(row: Row): SavedInvestigation {
  return {
    ...row,
    createdAt: new Date(row.createdAt).toISOString(),
    finishedAt: row.finishedAt ? new Date(row.finishedAt).toISOString() : null,
  };
}

export async function startInvestigation(
  incidentId: string,
  model: string,
): Promise<SavedInvestigation> {
  const [row] = await db
    .insert(investigations)
    .values({ incidentId, model })
    .returning();
  if (!row) throw new Error("Failed to save investigation");
  return toSaved(row);
}

export async function completeInvestigation(
  id: string,
  result: AIInvestigation,
): Promise<void> {
  await db
    .update(investigations)
    .set({ status: "done", result, finishedAt: sql`now()` })
    .where(eq(investigations.id, id));
}

export async function failInvestigation(
  id: string,
  error: string,
): Promise<void> {
  await db
    .update(investigations)
    .set({ status: "failed", error, finishedAt: sql`now()` })
    .where(eq(investigations.id, id));
}

export async function getLatestInvestigation(
  incidentId: string,
): Promise<SavedInvestigation | undefined> {
  const [row] = await db
    .select()
    .from(investigations)
    .where(eq(investigations.incidentId, incidentId))
    .orderBy(desc(investigations.createdAt))
    .limit(1);
  return row && toSaved(row);
}

/**
 * Runs left "running" by a server that stopped can never finish; mark them
 * failed so the UI doesn't wait forever. Call once on startup.
 */
export async function failInterruptedInvestigations(): Promise<number> {
  const rows = await db
    .update(investigations)
    .set({
      status: "failed",
      error: "Interrupted: the server restarted during the investigation",
      finishedAt: sql`now()`,
    })
    .where(eq(investigations.status, "running"))
    .returning({ id: investigations.id });
  return rows.length;
}
