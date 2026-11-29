import type {
  AIInvestigation,
  SavedInvestigation,
} from "../../../shared/types/analysis";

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

export async function runInvestigation(
  incidentId: string,
): Promise<AIInvestigation> {
  const response = await fetch(url(incidentId), { method: "POST" });
  if (!response.ok) {
    throw new Error(`AI request failed: ${response.status}`);
  }
  return response.json();
}
