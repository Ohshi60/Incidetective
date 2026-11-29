import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { buildApp } from "../src/app.js";
import { investigationSystemPrompt } from "../src/ai/investigation-input.js";
import { db } from "../src/db/client.js";
import { incidents, logs, serviceNotes } from "../src/db/schema.js";

describe("GET /incidents/:id/ai-investigation/prompt", () => {
  const app = buildApp();
  let incidentId: string;

  beforeEach(async () => {
    await db.delete(incidents);
    await db.delete(serviceNotes);
    const [incident] = await db
      .insert(incidents)
      .values({
        title: "Sessions failing",
        service: "auth",
        severity: "high",
        description: "Users are logged out",
      })
      .returning();
    incidentId = incident!.id;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await app.close();
  });

  const preview = () =>
    app.inject({ url: `/incidents/${incidentId}/ai-investigation/prompt` });

  it("returns the prompt with evidence and setup notes, without calling the model", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await db.insert(logs).values({
      incidentId,
      timestamp: "2026-01-01T10:00:00.000Z",
      service: "auth",
      level: "error",
      message: "connect ECONNREFUSED 10.0.0.5:6379",
    });
    await db
      .insert(serviceNotes)
      .values({ service: "auth", notes: "Redis runs on the NAS" });

    const response = await preview();

    expect(response.statusCode).toBe(200);
    const body = response.json<{
      system: string;
      user: string;
      model: string;
      estimatedPromptTokens: number;
      omitted: { findings: number };
    }>();
    expect(body.system).toBe(investigationSystemPrompt);
    expect(body.user).toContain("connect ECONNREFUSED 10.0.0.5:6379");
    expect(body.user).toContain("Redis runs on the NAS");
    expect(body.estimatedPromptTokens).toBeGreaterThan(0);
    expect(body.omitted.findings).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 400 when there is nothing to investigate", async () => {
    expect((await preview()).statusCode).toBe(400);
  });

  it("returns 404 for an unknown incident", async () => {
    const response = await app.inject({
      url: "/incidents/00000000-0000-0000-0000-000000000000/ai-investigation/prompt",
    });
    expect(response.statusCode).toBe(404);
  });
});
