import { describe, expect, it } from "vitest";
import { readChatStream } from "../src/ai/ollama.js";

/** A response whose body arrives in the given pieces. */
function streamed(pieces: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece));
        controller.close();
      },
    }),
  );
}

describe("readChatStream", () => {
  it("joins content across chunks and keeps the final stats", async () => {
    const lines = [
      { message: { content: '{"sum' }, done: false },
      { message: { content: 'mary":"x"}' }, done: false },
      {
        message: { content: "" },
        done: true,
        done_reason: "stop",
        eval_count: 7,
      },
    ].map((l) => JSON.stringify(l) + "\n");
    // Split mid-line to check that partial lines are buffered.
    const all = lines.join("");
    const result = await readChatStream(
      streamed([all.slice(0, 15), all.slice(15, 60), all.slice(60)]),
    );

    expect(result.content).toBe('{"summary":"x"}');
    expect(result.data.done_reason).toBe("stop");
    expect(result.data.eval_count).toBe(7);
  });

  it("reads a final line without a trailing newline", async () => {
    const result = await readChatStream(
      streamed([JSON.stringify({ message: { content: "{}" }, done: true })]),
    );
    expect(result.content).toBe("{}");
  });

  it("throws on an error chunk in the stream", async () => {
    await expect(
      readChatStream(
        streamed([
          JSON.stringify({ message: { content: "{" } }) + "\n",
          JSON.stringify({ error: "model runner crashed" }) + "\n",
        ]),
      ),
    ).rejects.toThrow("Ollama error: model runner crashed");
  });
});
