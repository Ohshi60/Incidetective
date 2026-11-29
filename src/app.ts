import Fastify from "fastify";
import type { CreateIncidentInput } from "../shared/types/incident.js";
import {
  createIncident,
  getIncident,
  listIncidents,
} from "./incidents/incident-store.js";
import { fetchIncidentLogs } from "./evidence/evidence-store.js";
import { analyseIncident } from "./analysis/incident-analysis.js";
import { generateReport } from "./analysis/reports/generate-report.js";
import multipart from "@fastify/multipart";
import { ingestLogs } from "./evidence/log-ingestion.js";
import { LogImportError } from "./evidence/log-import.js";
import { investigateWithAI, investigationModel } from "./ai/investigate.js";
import {
  completeInvestigation,
  failInvestigation,
  getLatestInvestigation,
  startInvestigation,
} from "./investigations/investigation-store.js";
import {
  MAX_SERVICE_NOTES_CHARS,
  getServiceNotes,
  setServiceNotes,
} from "./services/service-notes-store.js";
import {
  addDiagnosticEvidence,
  fetchDiagnosticEvidence,
} from "./evidence/diagnostic-store.js";

/** Largest log or diagnostic file accepted. Keep web/nginx.conf's
 * client_max_body_size above it. */
export const MAX_UPLOAD_MIB = 25;

export function buildApp() {
  const app = Fastify({ logger: true });

  // Background investigations; closing the app waits for them.
  const running = new Set<Promise<unknown>>();
  app.addHook("onClose", async () => {
    await Promise.allSettled(running);
  });

  app.register(multipart, {
    limits: {
      fileSize: MAX_UPLOAD_MIB * 1024 * 1024,
      files: 1,
    },
  });
  app.get("/health", () => {
    return { status: "ok" };
  });

  app.get("/incidents", async (req, res) => {
    const incidents = await listIncidents();
    return res.send(incidents);
  });
  app.get<{ Params: { id: string } }>("/incidents/:id", async (req, res) => {
    const incident = await getIncident(req.params.id);
    if (incident) {
      return res.code(200).send(incident);
    } else {
      return res.code(404).send({ error: "incident not found" });
    }
  });
  app.get<{ Params: { id: string } }>(
    "/incidents/:id/logs",
    async (req, res) => {
      const incident = await getIncident(req.params.id);
      if (!incident) {
        return res.code(404).send({ error: "incident not found" });
      }

      const incidentLogs = await fetchIncidentLogs(req.params.id);
      return res.code(200).send(incidentLogs);
    },
  );
  app.get<{ Params: { id: string } }>(
    "/incidents/:id/analysis",
    async (req, res) => {
      const incident = await getIncident(req.params.id);
      if (!incident) {
        return res.code(404).send({ error: "incident not found" });
      }

      const incidentLogs = await fetchIncidentLogs(req.params.id);
      const analysis = analyseIncident(incidentLogs);
      return res.code(200).send(analysis);
    },
  );
  app.get<{ Params: { id: string } }>(
    "/incidents/:id/report",
    async (req, res) => {
      const incident = await getIncident(req.params.id);
      if (!incident) {
        return res.code(404).send({ error: "incident not found" });
      }

      const incidentLogs = await fetchIncidentLogs(req.params.id);
      const report = generateReport(incident, incidentLogs);

      return res.code(200).send(report);
    },
  );
  app.post<{ Body: CreateIncidentInput }>(
    "/incidents",
    {
      schema: {
        body: {
          type: "object",
          required: ["title", "service", "severity", "description"],
          additionalProperties: false,
          properties: {
            title: { type: "string", minLength: 1 },
            service: { type: "string", minLength: 1 },
            severity: {
              type: "string",
              enum: ["low", "medium", "high", "critical"],
            },
            description: { type: "string", minLength: 1 },
          },
        },
      },
    },
    async (req, res) => {
      const incident = await createIncident(req.body);
      // temporary create synthetic evidence
      //loadSampleLogsForIncident(incident.id);
      return res.code(201).send(incident);
    },
  );
  app.post<{ Params: { id: string } }>(
    "/incidents/:id/logs/import",
    async (req, res) => {
      //check incident exists
      const incident = await getIncident(req.params.id);
      if (!incident) {
        return res.code(404).send({ error: "incident not found" });
      }

      const data = await req.file();
      if (!data) {
        return res.code(400).send({ error: "no file provided" });
      }
      try {
        const content = (await data.toBuffer()).toString("utf8");

        const importedRecords = await ingestLogs(incident.id, content);
        return res.code(201).send({ imported: importedRecords });
      } catch (error) {
        if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
          return res.code(413).send({
            error: `File exceeds the ${MAX_UPLOAD_MIB} MiB upload limit`,
          });
        }
        if (error instanceof LogImportError) {
          return res.code(400).send({
            error: "Invalid log file",
            line: error.line,
            message: error.message,
          });
        }
        throw error;
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    "/incidents/:id/diagnostics",
    async (req, res) => {
      const incident = await getIncident(req.params.id);

      if (!incident) {
        return res.code(404).send({ error: "Incident not found" });
      }

      try {
        const file = await req.file();

        if (!file) {
          return res.code(400).send({ error: "No file provided" });
        }

        const content = (await file.toBuffer()).toString("utf8");

        if (!content.trim()) {
          return res.code(400).send({ error: "File is empty" });
        }

        if (content.includes("\0")) {
          return res.code(400).send({
            error: "Only text diagnostic files are supported",
          });
        }

        const saved = await addDiagnosticEvidence(
          incident.id,
          file.filename,
          content,
        );

        return res.code(201).send(saved);
      } catch (error) {
        if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
          return res.code(413).send({
            error: `File exceeds the ${MAX_UPLOAD_MIB} MiB upload limit`,
          });
        }

        throw error;
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    "/incidents/:id/diagnostics",
    async (req, res) => {
      const incident = await getIncident(req.params.id);

      if (!incident) {
        return res.code(404).send({ error: "Incident not found" });
      }

      const diagnostics = await fetchDiagnosticEvidence(incident.id);

      return res.code(200).send(diagnostics);
    },
  );

  app.post<{ Params: { id: string } }>(
    "/incidents/:id/ai-investigation",
    async (req, reply) => {
      const incident = await getIncident(req.params.id);

      if (!incident) {
        return reply.code(404).send({
          error: "Incident not found",
        });
      }

      const logs = await fetchIncidentLogs(incident.id);
      const diagnostics = await fetchDiagnosticEvidence(incident.id);
      const report = generateReport(incident, logs);

      if (report.findings.length === 0) {
        return reply.code(400).send({
          error: "No errors, warnings or notable info lines to investigate",
        });
      }

      const latest = await getLatestInvestigation(incident.id);
      if (latest?.status === "running") {
        return reply.code(409).send(latest);
      }

      const setupNotes = await getServiceNotes(incident.service);
      const run = await startInvestigation(incident.id, investigationModel());

      // Runs in the background: CPU inference can take many minutes, longer
      // than a proxy keeps a request open. The client polls the GET route.
      const task = investigateWithAI(report, logs, diagnostics, { setupNotes })
        .then((result) => completeInvestigation(run.id, result))
        .catch(async (error: unknown) => {
          req.log.error(error, "AI investigation failed");
          await failInvestigation(
            run.id,
            error instanceof Error ? error.message : String(error),
          );
        })
        .catch((error: unknown) => {
          req.log.error(error, "Saving the failed investigation failed");
        })
        .finally(() => running.delete(task));
      running.add(task);

      return reply.code(202).send(run);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/incidents/:id/ai-investigation",
    async (req, reply) => {
      const incident = await getIncident(req.params.id);
      if (!incident) {
        return reply.code(404).send({ error: "Incident not found" });
      }

      const latest = await getLatestInvestigation(incident.id);
      if (!latest) {
        return reply.code(404).send({ error: "No investigation yet" });
      }
      return latest;
    },
  );

  app.get<{ Params: { service: string } }>(
    "/services/:service/notes",
    async (req) => ({
      service: req.params.service,
      notes: await getServiceNotes(req.params.service),
    }),
  );

  app.put<{ Params: { service: string }; Body: { notes: string } }>(
    "/services/:service/notes",
    {
      schema: {
        body: {
          type: "object",
          required: ["notes"],
          additionalProperties: false,
          properties: {
            notes: { type: "string", maxLength: MAX_SERVICE_NOTES_CHARS },
          },
        },
      },
    },
    async (req) => {
      await setServiceNotes(req.params.service, req.body.notes);
      return { service: req.params.service, notes: req.body.notes };
    },
  );

  return app;
}
