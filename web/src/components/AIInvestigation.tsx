import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InvestigationReport } from "../../../shared/types/report";
import {
  fetchLatestInvestigation,
  runInvestigation,
} from "@/api/investigations";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

const POLL_MS = 3000;

/** Seconds since `since`, updated every second; null when not given. */
function useElapsedSeconds(since: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  if (!since) return null;
  return Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

interface Props {
  report: InvestigationReport;
}

export function AIInvestigation({ report }: Props) {
  const queryClient = useQueryClient();
  const queryKey = ["investigation", report.incidentId];
  const saved = useQuery({
    queryKey,
    queryFn: () => fetchLatestInvestigation(report.incidentId),
    // Poll while a run is in progress; it runs on the server in the background.
    refetchInterval: (query) =>
      query.state.data?.status === "running" ? POLL_MS : false,
  });
  const investigation = useMutation({
    mutationFn: () => runInvestigation(report.incidentId),
    onSuccess: (run) => queryClient.setQueryData(queryKey, run),
  });

  const latest = saved.data;
  const result = latest?.status === "done" ? latest.result : null;
  const isRunning = investigation.isPending || latest?.status === "running";
  const elapsed = useElapsedSeconds(
    latest?.status === "running" ? latest.createdAt : null,
  );

  // One cited evidence item, resolved from its ID (F, C or D).
  const renderEvidence = (id: string) => {
    const context = result?.contextEvidence.find((log) => log.id === id);
    const diagnostic = result?.diagnosticEvidence.find(
      (file) => file.id === id,
    );
    const finding = result?.findingEvidence.find((f) => f.id === id);

    const message = diagnostic?.excerpt ?? context?.message ?? finding?.message;

    if (!message) return null;

    return (
      <div key={id} className="rounded-md bg-muted/50 p-3 text-xs">
        <div className="mb-2 flex items-center gap-2">
          <span className="font-semibold">{id}</span>
          <span className="min-w-0 break-all text-muted-foreground">
            {diagnostic
              ? `${diagnostic.fileName} · diagnostic file`
              : `${context?.service ?? finding?.service} · ${
                  context?.level ?? finding?.level
                }`}
          </span>
        </div>

        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">
          {message}
        </pre>
      </div>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>AI Investigation</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button
          disabled={isRunning || report.findings.length === 0}
          onClick={() => investigation.mutate()}
        >
          {isRunning ? "Investigating..." : "Investigate with AI"}
        </Button>

        {isRunning && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-3 rounded-lg border bg-muted/30 p-4"
          >
            <span
              aria-hidden="true"
              className="mt-1 size-4 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent"
            />

            <div className="space-y-1">
              <p className="text-sm font-medium">Analyzing incident evidence</p>

              <p className="text-sm text-muted-foreground">
                Running the local AI model against error findings, contextual
                logs, and diagnostic evidence. CPU inference may take a while.
              </p>

              <p className="text-xs text-muted-foreground">
                {elapsed !== null && `Running for ${formatDuration(elapsed)}. `}
                It keeps running on the server if you leave this page.
              </p>
            </div>
          </div>
        )}

        {saved.isError && (
          <p role="alert" className="text-sm text-destructive">
            {saved.error.message}
          </p>
        )}

        {investigation.isError && (
          <p role="alert" className="text-sm text-destructive">
            {investigation.error.message}
          </p>
        )}

        {!isRunning && latest?.status === "failed" && (
          <p role="alert" className="text-sm text-destructive">
            The last investigation failed: {latest.error}
          </p>
        )}

        {!isRunning && latest && result && (
          <p className="text-xs text-muted-foreground">
            Generated {new Date(latest.createdAt).toLocaleString()} with{" "}
            {latest.model}.
          </p>
        )}

        {!isRunning && result && (
          <div className="space-y-4">
            <p className="text-sm">{result.summary}</p>
            {result.hypotheses.map((h, index) => (
              <div key={index} className="space-y-2 rounded-lg border p-4">
                <h4 className="font-semibold">Hypothesis {index + 1}</h4>
                <p className="text-sm">{h.cause}</p>

                <details className="rounded-md border p-3">
                  <summary className="cursor-pointer text-sm font-medium">
                    Supporting evidence ({h.evidenceIds.length})
                  </summary>

                  <div className="mt-3 space-y-2">
                    {h.evidenceIds.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        No direct supporting evidence cited.
                      </p>
                    )}

                    {h.evidenceIds.map(renderEvidence)}
                  </div>
                </details>

                <p className="text-sm">
                  <strong>Next step:</strong> {h.nextStep}
                </p>
              </div>
            ))}

            {result.ruledOut.length > 0 && (
              <div className="space-y-3 rounded-lg border p-4">
                <h3 className="font-semibold">Ruled out</h3>
                <p className="text-sm text-muted-foreground">
                  Evidence that looks alarming but the AI judged unrelated to
                  the problem.
                </p>
                {result.ruledOut.map((item, index) => (
                  <details key={index} className="rounded-md border p-3">
                    <summary className="cursor-pointer text-sm">
                      {item.reason}
                    </summary>
                    <div className="mt-3 space-y-2">
                      {item.evidenceIds.map(renderEvidence)}
                    </div>
                  </details>
                ))}
              </div>
            )}

            {result.missingEvidence.length > 0 && (
              <div className="rounded-lg border p-4 space-y-3">
                <h3 className="font-semibold">
                  Suggested Follow-up Investigations
                </h3>

                <p className="text-sm text-muted-foreground">
                  Additional diagnostics that may help determine the underlying
                  cause.
                </p>

                <ul className="list-disc space-y-2 pl-5">
                  {result.missingEvidence.map((request, index) => (
                    <li key={index} className="text-sm">
                      {request}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              AI-generated hypotheses. Verify before acting.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
