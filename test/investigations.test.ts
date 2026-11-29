import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { SavedInvestigation } from "../shared/types/analysis.js";
import { buildApp } from "../src/app.js";
import { db } from "../src/db/client.js";
import { incidents, investigations, logs } from "../src/db/schema.js";
import {
  failInterruptedInvestigations,
  startInvestigation,
} from "../src/investigations/investigation-store.js";

const answer = {
  summary: "Redis refused connections.",
  ruledOut: [],
  hypotheses: [
    {
      cause: "Redis is down",
      evidenceIds: ["F1"],
      nextStep: "Check the Redis container",
      missingEvidence: [],
    },
  ],
};

function mockOllama(response: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(response())),
  );
  vi.spyOn(console, "log").mockImplementation(() => undefined);
}

const ok = () =>
  new Response(
    JSON.stringify({
      message: { content: JSON.stringify(answer) },
      done: true,
      done_reason: "stop",
    }),
  );

describe("AI investigation runs", () => {
  const app = buildApp();
  let incidentId: string;

  beforeEach(async () => {
    await db.delete(incidents);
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
    await db.insert(logs).values({
      incidentId,
      timestamp: "2026-01-01T10:00:00.000Z",
      service: "auth",
      level: "error",
      message: "connect ECONNREFUSED 10.0.0.5:6379",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const latest = () =>
    app.inject({ url: `/incidents/${incidentId}/ai-investigation` });
  const run = () =>
    app.inject({
      method: "POST",
      url: `/incidents/${incidentId}/ai-investigation`,
    });

  /** Wait for the background run to finish and return it. */
  const finished = () =>
    vi.waitFor(async () => {
      const saved = (await latest()).json<SavedInvestigation>();
      expect(saved.status).not.toBe("running");
      return saved;
    });

  it("returns 404 before the first investigation", async () => {
    expect((await latest()).statusCode).toBe(404);
  });

  it("saves a finished investigation with its cited findings", async () => {
    mockOllama(ok);
    const started = await run();
    expect(started.statusCode).toBe(202);
    expect(started.json()).toMatchObject({ status: "running", result: null });

    const saved = await finished();
    expect(saved).toMatchObject({ status: "done", error: null });
    expect(new Date(saved.finishedAt ?? "").toISOString()).toBe(
      saved.finishedAt,
    );
    expect(saved.result?.summary).toBe("Redis refused connections.");
    expect(saved.result?.findingEvidence).toEqual([
      expect.objectContaining({
        id: "F1",
        message: "connect ECONNREFUSED 10.0.0.5:6379",
      }),
    ]);
  });

  it("saves a failed investigation with the error", async () => {
    mockOllama(() => new Response("model not found", { status: 404 }));
    vi.spyOn(app.log, "error").mockImplementation(() => undefined);
    expect((await run()).statusCode).toBe(202);

    const saved = await finished();
    expect(saved.status).toBe("failed");
    expect(saved.result).toBeNull();
    expect(saved.error).toContain("HTTP 404");
  });

  it("refuses a second run while one is running", async () => {
    let answer: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const first = await run();
    const second = await run();
    expect(second.statusCode).toBe(409);
    expect(second.json<SavedInvestigation>().id).toBe(
      first.json<SavedInvestigation>().id,
    );

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    answer(ok());
    expect((await finished()).status).toBe("done");
  });

  it("marks runs left running by a stopped server as failed", async () => {
    await startInvestigation(incidentId, "qwen3:4b-instruct");
    expect(await failInterruptedInvestigations()).toBe(1);

    const [row] = await db.select().from(investigations);
    expect(row?.status).toBe("failed");
    expect(row?.error).toMatch(/server restarted/);
  });
});
