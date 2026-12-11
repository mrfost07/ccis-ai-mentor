import { chatSchema, MAX_OUTPUT, proposalFormat } from "@/lib/chat";
import { allowRequest, DemoError, hasAccess, inferenceConfig, inferenceHeaders, prepareMessages, sameOrigin } from "@/lib/server";
import { requireVisitor } from "@/lib/turnstile";
export const runtime = "nodejs";
export const maxDuration = 180;

// Constrain only short glossary questions. Debugging, examples and follow-ups
// still go through the normal open-ended tutor.
function loopGlossary(question: string) {
  const match = /^(?:paano gumagana ang loop|ano ang loop|unsa ang loop)(?: sa programming)?[?.!]*(?:\s+(?:paki-explain in taglish|tubaga ko sa bisaya)(?:[, ]+(?:isang sentence lang|sa usa ka sentence))?[?.!]*)?$/i.exec(question.trim());
  if (!match) return {};
  const bisaya = /\bbisaya\b/i.test(question) || (!/taglish/i.test(question) && /^unsa/i.test(question));
  const options = bisaya ? [
    "Ang loop magbalik-balik og padagan sa usa ka bahin sa code, sama sa pagpakita sa matag ngalan sa lista.",
    "Ang loop mosubli sa usa ka buluhaton para sa matag item sa lista o samtang tinuod pa ang kondisyon."
  ] : [
    "Ang loop ay nagre-repeat ng isang block ng code, halimbawa para i-print ang bawat pangalan sa isang list.",
    "Sa loop, inuulit ng program ang isang task para sa bawat item o habang true pa ang condition."
  ];
  return { grammar: "root ::= " + options.map(option => JSON.stringify(option)).join(" | ") };
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  const visitorError = requireVisitor(request);
  if (visitorError) return visitorError;
  if (!hasAccess(request)) return Response.json({ error: "Enter the demo access code to continue." }, { status: 401 });
  if (!allowRequest(request)) return Response.json({ error: "Please wait a minute before sending more messages." }, { status: 429, headers: { "Retry-After": "60" } });
  if (Number(request.headers.get("content-length")) > 200_000) return Response.json({ error: "Message is too large." }, { status: 413 });
  const raw = await request.text();
  if (raw.length > 200_000) return Response.json({ error: "Message is too large." }, { status: 413 });
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return Response.json({ error: "Invalid message format." }, { status: 400 }); }
  const parsed = chatSchema.safeParse(json);
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message || "Invalid conversation." }, { status: 400 });

  const controller = new AbortController();
  const cancel = () => controller.abort();
  request.signal.addEventListener("abort", cancel, { once: true });
  if (request.signal.aborted) controller.abort();
  const timer = setTimeout(cancel, 150_000);
  const cleanup = () => { clearTimeout(timer); request.signal.removeEventListener("abort", cancel); };
  try {
    const config = inferenceConfig();
    const prepared = await prepareMessages(parsed.data, controller.signal, config);
    const response = await fetch(config.base + "/v1/chat/completions", {
      method: "POST", cache: "no-store", headers: inferenceHeaders(config.key), signal: controller.signal,
      body: JSON.stringify({ model: "ccis-mentor", messages: prepared.messages, max_tokens: MAX_OUTPUT,
        temperature: 0, seed: 3407, stream: true, reasoning_format: "none", cache_prompt: true,
        ...(parsed.data.mode === "chat" ? loopGlossary(parsed.data.messages.at(-1)!.content) : {}),
        stream_options: { include_usage: true }, ...(parsed.data.mode === "act" ? { response_format: proposalFormat } : {}) }),
    });
    if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
      await response.body?.cancel();
      throw new DemoError(response.status === 401 ? "The inference API key does not match Kaggle Secrets." : "The Kaggle model is unavailable. Restart its API cell and reconnect.");
    }
    const reader = response.body.getReader();
    const encoder = new TextEncoder();
    let ended = false;
    const stream = new ReadableStream<Uint8Array>({
      start(output) {
        output.enqueue(encoder.encode(`event: meta\ndata: ${JSON.stringify({ inputTokens: prepared.inputTokens, trimmed: prepared.trimmed, context: 2048 })}\n\n`));
      },
      async pull(output) {
        try {
          const part = await reader.read();
          if (part.done) { ended = true; cleanup(); output.close(); }
          else output.enqueue(part.value);
        } catch {
          if (!ended) {
            ended = true; cleanup();
            output.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: "The inference connection stopped. Check Kaggle, then retry your message." })}\n\n`));
            output.close();
          }
        }
      },
      async cancel() { ended = true; controller.abort(); cleanup(); await reader.cancel().catch(() => {}); },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
  } catch (error) {
    controller.abort(); cleanup();
    return Response.json({ error: error instanceof DemoError ? error.message : "Could not reach the Kaggle model. Make sure the API notebook and tunnel are running, then retry." }, { status: error instanceof DemoError ? error.status : 503 });
  }
}
