import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CopilotClient as CopilotClientType } from "@microsoft/copilot-sdk" with { "resolution-mode": "import" };
import { generatedAppDraftSchema, type GeneratedAppDraft } from "./appManifest";

const systemMessage = [
  "You create BPhone app drafts as declarative data, never executable code.",
  "Return exactly one app matching the supplied structured response schema.",
  "Use manifest schemaVersion 2 with 1-12 pages. Each page needs a unique kebab-case id and at least one text or button block.",
  "Use only the supported actions: navigate to an existing page, profile, server-info, contacts, or messages.",
  "Request only permissions required by the buttons, and include every required permission exactly once.",
  "Only include an action when the user's idea clearly asks for it. In particular, do not add messages actions unless requested.",
  "Do not include JavaScript, HTML, shell commands, external services, or unsupported app capabilities."
].join(" ");

// Strict structured outputs support anyOf, and the literal discriminators keep branches exclusive.
function replaceOneOfWithAnyOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(replaceOneOfWithAnyOf);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [
    key === "oneOf" ? "anyOf" : key,
    replaceOneOfWithAnyOf(nested)
  ]));
}

function isJsonSchemaRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export class CopilotAppGenerationError extends Error {
  constructor(message: string, readonly statusCode = 502) {
    super(message);
    this.name = "CopilotAppGenerationError";
  }
}

export async function generateCopilotAppDraft(
  prompt: string,
  githubToken: string
): Promise<GeneratedAppDraft> {
  const dataDirectory = await mkdtemp(path.join(tmpdir(), "bphone-copilot-"));
  let client: CopilotClientType | undefined;
  let session: Awaited<ReturnType<CopilotClientType["createSession"]>> | undefined;

  try {
    const { CopilotClient, RuntimeConnection } = await import("@microsoft/copilot-sdk");
    client = new CopilotClient({
      mode: "empty",
      runtime: RuntimeConnection.forInProcess({ baseDirectory: dataDirectory })
    });
    await client.start();
    session = await client.createSession({
      model: "auto",
      github: { token: githubToken, telemetryEnabled: false },
      tools: { availableTools: [] },
      systemMessage: { mode: "replace", content: systemMessage },
      workingDirectory: dataDirectory
    });
    const responseSchema = replaceOneOfWithAnyOf(generatedAppDraftSchema.toJSONSchema());
    if (!isJsonSchemaRecord(responseSchema)) {
      throw new Error("Could not build the Copilot response schema.");
    }
    const response = await session.sendAndWait({
      prompt: `Create a BPhone app draft for this idea:\n${prompt}`,
      responseSchema
    }, 60_000);
    if (!response?.data.content) {
      throw new Error("Copilot returned an empty app draft.");
    }
    return generatedAppDraftSchema.parse(JSON.parse(response.data.content));
  } catch {
    throw new CopilotAppGenerationError(
      "GitHub Copilot could not generate this draft. Check that the connected GitHub account has Copilot access, then try again."
    );
  } finally {
    try {
      if (session && client) await client.deleteSession(session.sessionId);
    } finally {
      try {
        if (client) {
          const shutdownErrors = await client.stop();
          if (shutdownErrors.length) {
            throw new AggregateError(shutdownErrors, "Could not stop the Copilot runtime cleanly.");
          }
        }
      } finally {
        await rm(dataDirectory, { recursive: true, force: true });
      }
    }
  }
}
