import "jsr:@supabase/functions-js/edge-runtime.d.ts";

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    const expectedToken = Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");

    if (expectedToken && mode === "subscribe" && token === expectedToken && challenge) {
      return new Response(challenge, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    return new Response("Verificación no válida", { status: 403 });
  }

  if (req.method === "POST") {
    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload !== "object") {
      return new Response("Solicitud no válida", { status: 400 });
    }
    const entries = Array.isArray(payload.entry) ? payload.entry.length : 0;
    console.log("WhatsApp webhook recibido", JSON.stringify({
      object: payload.object ?? null,
      entries,
    }));
    return new Response("EVENT_RECEIVED", {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new Response("Método no permitido", { status: 405 });
});