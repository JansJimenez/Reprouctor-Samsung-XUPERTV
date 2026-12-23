/**
 * Cloudflare Worker para recibir reportes de XuperTV webOS y reenviarlos a Telegram.
 *
 * Pasos para activarlo (gratis en Cloudflare Workers):
 * 1. Crea un Worker nuevo en https://dash.Creá un bot en @BotFather (te da BOT_TOKEN) y anotá tu CHAT_ID (tu chat o grupo, podés verlo con @userinfobot).
 En Cloudflare Workers (dash.cloudflare.com), creá un Worker, pegá 
 telegram-report-worker.js
  y cargá BOT_TOKEN y CHAT_ID en Settings → Variables and Secrets.
 Pasame la URL del Worker (https://....workers.dev) —o pegala en REPORT_WEBHOOK_URL en 
 index.js
 — y recompilamos el .ipk.cloudflare.com y pega este archivo.
 * 2. En Settings -> Variables and Secrets del Worker agrega:
 *    - BOT_TOKEN: el token de @BotFather
 *    - CHAT_ID: tu ID de usuario, grupo o canal (ej. -1001234567890)
 * 3. Copia la URL del Worker (ej. https://xupertv-logs.tuusuario.workers.dev)
 *    y pegala en REPORT_WEBHOOK_URL dentro de:
 *    webos/services/com.webosflux.xuptertv.fidelity.service/index.js
 */
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") {
      return new Response("OK", { status: 200, headers: cors });
    }
    let data;
    try {
      data = await request.json();
    } catch {
      return new Response("Bad JSON", { status: 400 });
    }
    const id = String(data.id || "RPT");
    const ver = String(data.version || "?");
    const report = String(data.report || "").slice(0, 3800);
    const text = `📺 XuperTV ${ver} — ${id}\n\n${report}`;

    const tgRes = await fetch(
      `https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: env.CHAT_ID,
          text,
        }),
      }
    );

    if (!tgRes.ok) {
      const errTxt = await tgRes.text();
      return new Response(
        JSON.stringify({ ok: false, error: errTxt.slice(0, 120) }),
        { status: 502, headers: { "Content-Type": "application/json", ...cors } }
      );
    }

    return new Response(JSON.stringify({ ok: true, id }), {
      status: 200,
      headers: { "Content-Type": "application/json", ...cors },
    });
  },
};
