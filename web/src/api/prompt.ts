export interface PromptPreview {
  model: string;
  numCtx: number;
  numPredict: number;
  system: string;
  /** The evidence JSON, exactly as sent. */
  user: string;
  schema: object;
  estimatedPromptTokens: number;
  omitted: { findings: number; contextLogs: number; diagnostics: number };
}

export async function fetchPromptPreview(
  incidentId: string,
): Promise<PromptPreview> {
  const response = await fetch(
    `/api/incidents/${incidentId}/ai-investigation/prompt`,
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      body.error ?? `Failed to load the prompt: ${response.status}`,
    );
  }
  return response.json();
}
