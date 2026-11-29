/**
 * Drop-in AI Agent tool wrapper for CleanPage Edge API via RapidAPI.
 * Usage:
 *   RAPIDAPI_KEY=your_key node examples/openai-tool.mjs https://nextjs.org
 */

const RAPIDAPI_HOST = "cleanpage-web-to-markdown-metadata-tech-stack.p.rapidapi.com";

export const cleanPageToolDefinition = {
  type: "function",
  function: {
    name: "extract_webpage",
    description:
      "Fetch any public URL and return clean LLM-ready Markdown, OpenGraph/JSON-LD metadata, tech stack, and public contact/social signals.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public http(s) URL to analyze" },
        maxLength: { type: "integer", description: "Max Markdown characters (default 12000)" },
      },
      required: ["url"],
    },
  },
};

export async function runCleanPageTool({ url, maxLength = 12000 }) {
  const apiKey = process.env.RAPIDAPI_KEY;
  if (!apiKey) {
    throw new Error("Set RAPIDAPI_KEY environment variable (get a free key at https://rapidapi.com/jiratthapol/api/cleanpage-web-to-markdown-metadata-tech-stack)");
  }

  const endpoint = new URL(`https://${RAPIDAPI_HOST}/v1/extract`);
  endpoint.searchParams.set("url", url);
  endpoint.searchParams.set("maxLength", String(maxLength));

  const res = await fetch(endpoint, {
    headers: {
      "X-RapidAPI-Key": apiKey,
      "X-RapidAPI-Host": RAPIDAPI_HOST,
    },
  });

  if (!res.ok) {
    throw new Error(`CleanPage API error ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2] || "https://example.com";
  const result = await runCleanPageTool({ url: target });
  console.log(JSON.stringify({
    title: result.data.metadata.title,
    tokens: result.data.content.stats.estimatedTokens,
    techStack: result.data.techStack.technologies.map((t) => t.name),
    emails: result.data.signals.emails,
    markdownPreview: result.data.content.markdown.slice(0, 400),
  }, null, 2));
}
