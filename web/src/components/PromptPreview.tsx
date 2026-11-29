import { useQuery } from "@tanstack/react-query";
import { fetchPromptPreview } from "@/api/prompt";

interface Props {
  incidentId: string;
}

/** JSON reformatted for reading; falls back to the raw text. */
function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}

/**
 * What the next AI investigation would send to the model. Mounted only
 * while its panel is open, so it reflects the current logs and notes.
 */
export function PromptPreview({ incidentId }: Props) {
  const prompt = useQuery({
    queryKey: ["incidents", incidentId, "prompt"],
    queryFn: () => fetchPromptPreview(incidentId),
    gcTime: 0,
  });

  if (prompt.isPending) {
    return <p className="text-sm text-muted-foreground">Loading prompt...</p>;
  }
  if (prompt.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {prompt.error.message}
      </p>
    );
  }

  const { data } = prompt;
  const { findings, contextLogs, diagnostics } = data.omitted;
  const omitted = [
    findings && `${findings} finding${findings === 1 ? "" : "s"}`,
    contextLogs && `${contextLogs} warning${contextLogs === 1 ? "" : "s"}`,
    diagnostics &&
      `${diagnostics} diagnostic file${diagnostics === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Model <span className="font-mono">{data.model}</span> · about{" "}
        {data.estimatedPromptTokens.toLocaleString()} prompt tokens of a{" "}
        {data.numCtx.toLocaleString()}-token context (
        {data.numPredict.toLocaleString()} reserved for the answer).
        {omitted.length > 0 && ` Left out to fit: ${omitted.join(", ")}.`}
      </p>

      <section className="space-y-2">
        <h4 className="text-sm font-semibold">System prompt</h4>
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 font-mono text-xs">
          {data.system}
        </pre>
      </section>

      <section className="space-y-2">
        <h4 className="text-sm font-semibold">
          Evidence{" "}
          <span className="font-normal text-muted-foreground">
            (sent as compact JSON, formatted here)
          </span>
        </h4>
        <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 font-mono text-xs">
          {pretty(data.user)}
        </pre>
      </section>

      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          Answer schema
        </summary>
        <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">
          {JSON.stringify(data.schema, null, 2)}
        </pre>
      </details>
    </div>
  );
}
