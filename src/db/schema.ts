import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  pgEnum,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import type { AIInvestigation } from "../../shared/types/analysis.js";

export const severityEnum = pgEnum("severity", [
  "low",
  "medium",
  "high",
  "critical",
]);

export const incidents = pgTable("incidents", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: varchar("title", { length: 255 }).notNull(),
  service: varchar("service", { length: 255 }).notNull(),
  severity: severityEnum("severity").notNull(),
  description: text("description").notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
    mode: "string",
  })
    .notNull()
    .defaultNow(),
});

export const logLevelEnum = pgEnum("log_level", [
  "debug",
  "info",
  "warn",
  "error",
]);

export const logs = pgTable("logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  incidentId: uuid("incident_id")
    .notNull()
    .references(() => incidents.id, { onDelete: "cascade" }),
  timestamp: timestamp("timestamp", {
    withTimezone: true,
    mode: "string",
  }).notNull(),

  service: varchar("service", { length: 255 }).notNull(),
  level: logLevelEnum("level").notNull(),
  message: text("message").notNull(),
});

export const diagnosticEvidence = pgTable("diagnostic_evidence", {
  id: uuid("id").primaryKey().defaultRandom(),
  incidentId: uuid("incident_id")
    .notNull()
    .references(() => incidents.id, { onDelete: "cascade" }),
  fileName: varchar("filename", { length: 255 }).notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", {
    withTimezone: true,
    mode: "string",
  })
    .notNull()
    .defaultNow(),
});

/**
 * What the user knows about a service's setup (versions, hardware, what's
 * normal), sent to the AI with every investigation of that service.
 */
export const serviceNotes = pgTable("service_notes", {
  service: varchar("service", { length: 255 }).primaryKey(),
  notes: text("notes").notNull(),
  updatedAt: timestamp("updated_at", {
    withTimezone: true,
    mode: "string",
  })
    .notNull()
    .defaultNow(),
});

export const investigationStatusEnum = pgEnum("investigation_status", [
  "running",
  "done",
  "failed",
]);

/** AI investigation runs. The newest one per incident is shown in the UI. */
export const investigations = pgTable(
  "investigations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    incidentId: uuid("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    status: investigationStatusEnum("status").notNull().default("running"),
    model: varchar("model", { length: 255 }).notNull(),
    result: jsonb("result").$type<AIInvestigation>(),
    error: text("error"),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "string",
    })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", {
      withTimezone: true,
      mode: "string",
    }),
  },
  (t) => [
    index("investigations_incident_created_idx").on(t.incidentId, t.createdAt),
  ],
);
