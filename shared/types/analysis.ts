import type { LogEntry } from "./evidence.js";

/**
 * Recurring messages clustered into one pattern. "info" groups only contain
 * info lines that mention failure words (see isNotableInfo).
 */
export interface LogGroup {
  level: "error" | "warn" | "info";
  service: string;
  normalizedMessage: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  evidence: LogEntry[];
}

export interface IncidentAnalysis {
  totalLogs: number;
  errorCount: number;
  warningCount: number;
  affectedServices: string[];
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  errorGroups: LogGroup[];
  warningGroups: LogGroup[];
  /** Info-level lines mentioning failure words, e.g. "unusable node". */
  notableInfoGroups: LogGroup[];
}

export interface AIInvestigation {
  summary: string;
  /** Evidence the model judged misleading, with its reason. */
  ruledOut: {
    evidenceIds: string[];
    reason: string;
  }[];
  hypotheses: {
    cause: string;
    evidenceIds: string[];
    nextStep: string;
  }[];
  /** Model that produced the answer. */
  model: string;
  /**
   * The findings sent as F1..Fn, so a saved investigation still shows them
   * after more logs change the report.
   */
  findingEvidence: {
    id: string;
    service: string;
    level: LogGroup["level"];
    pattern: string;
    message: string;
  }[];
  contextEvidence: {
    id: string;
    timestamp: string;
    service: string;
    level: LogEntry["level"];
    message: string;
  }[];
  missingEvidence: string[];
  diagnosticEvidence: {
    id: string;
    fileName: string;
    excerpt: string;
  }[];
}

/** A saved AI investigation run. */
export interface SavedInvestigation {
  id: string;
  incidentId: string;
  status: "running" | "done" | "failed";
  model: string;
  /** Set when status is "done". */
  result: AIInvestigation | null;
  /** Set when status is "failed". */
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}
