import type { SavedInvestigation } from "../../../shared/types/analysis";

const url = (incidentId: string) =>
  `/api/incidents/${incidentId}/ai-investigation`;

/** The newest investigation run, or null if there is none yet. */
export async function fetchLatestInvestigation(
  incidentId: string,
): Promise<SavedInvestigation | null> {
  const response = await fetch(url(incidentId));
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Failed to load the investigation: ${response.status}`);
  }
  return response.json();
}

/**
 * Starts a background investigation and returns the running run (also when
 * one was already running: the API answers 409 with that run).
 */
export async function runInvestigation(
  incidentId: string,
): Promise<SavedInvestigation> {
  const response = await fetch(url(incidentId), { method: "POST" });
  if (!response.ok && response.status !== 409) {
    throw new Error(`AI request failed: ${response.status}`);
  }
  return response.json();
}
