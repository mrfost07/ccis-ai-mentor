import { hasAccess, inferenceConfig, inferenceHeaders } from "@/lib/server";
import { requireVisitor } from "@/lib/turnstile";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const visitorError = requireVisitor(request);
  if (visitorError) return visitorError;
  if (!hasAccess(request)) return Response.json({ state: "locked", message: "Enter the demo access code." }, { headers: { "Cache-Control": "no-store" } });
  try {
    const config = inferenceConfig();
    const response = await fetch(config.base + "/v1/chat/completions/input_tokens", {
      method: "POST", body: JSON.stringify({ model: "ccis-mentor", messages: [{ role: "user", content: "hi" }], reasoning_format: "none" }),
      headers: inferenceHeaders(config.key), signal: AbortSignal.timeout(5000), cache: "no-store",
    });
    const health = response.ok ? await response.json().catch(() => null) : null;
    const ready = Number.isInteger(health?.input_tokens) && health.input_tokens > 0;
    return Response.json({ state: ready ? "ready" : "offline", model: process.env.INFERENCE_MODEL_LABEL || "Q5_K_M", message: ready ? "Kaggle token check passed" : "Kaggle is loading or unavailable. Try reconnecting shortly." }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ state: "offline", message: "Model offline. Start the Kaggle API notebook and check the Vercel connection settings." }, { headers: { "Cache-Control": "no-store" } });
  }
}
