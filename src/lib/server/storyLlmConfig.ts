import "server-only";

export type StoryLlmProvider = "deepinfra" | "openai";

export type StoryLlmConfig = {
  provider: StoryLlmProvider;
  apiKey: string;
  baseUrl: string;
  model: string;
};

function readProvider(): StoryLlmProvider {
  const raw = process.env.STORY_LLM_PROVIDER?.trim().toLowerCase();

  if (raw === "openai") {
    return "openai";
  }

  return "deepinfra";
}

export function getStoryLlmConfig(): StoryLlmConfig {
  const provider = readProvider();

  if (provider === "openai") {
    return {
      provider,
      apiKey: process.env.OPENAI_API_KEY ?? "",
      baseUrl: "https://api.openai.com/v1",
      model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    };
  }

  return {
    provider,
    apiKey: process.env.DEEPINFRA_API_KEY ?? "",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    model:
      process.env.DEEPINFRA_MODEL ??
      "meta-llama/Meta-Llama-3.1-8B-Instruct",
  };
}

export function assertStoryLlmConfig(config: StoryLlmConfig) {
  if (!config.apiKey) {
    const envName =
      config.provider === "openai" ? "OPENAI_API_KEY" : "DEEPINFRA_API_KEY";

    throw new Error(`Missing ${envName}.`);
  }

  if (!config.model) {
    throw new Error("Missing story LLM model.");
  }
}