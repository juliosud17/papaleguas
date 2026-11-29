// Edge Function "avisar-motoboy": manda a notificação "Sua vez!" para o celular do motoboy.
// É chamada pelo banco (gatilho saidas_aviso) quando uma saída pronta é entregue a um motoboy.
// Segredos necessários (Edge Functions → Secrets): VAPID_PUBLIC e VAPID_PRIVATE.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
webpush.setVapidDetails("mailto:papaleguas@example.com", Deno.env.get("VAPID_PUBLIC")!, Deno.env.get("VAPID_PRIVATE")!);

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  let saida_id = "";
  try { ({ saida_id } = await req.json()); } catch (_) { /* corpo inválido */ }
  if (!saida_id) return new Response("faltou saida_id", { status: 400 });

  // Marca como avisada só se ainda não foi: evita aviso repetido
  const { data: s, error } = await sb.from("saidas")
    .update({ ts_avisado: new Date().toISOString() })
    .eq("id", saida_id).eq("status", "pronta").not("motoboy_id", "is", null).is("ts_avisado", null)
    .select("id, motoboy_id, pedidos").maybeSingle();
  if (error) return new Response(error.message, { status: 500 });
  if (!s) return new Response("nada a avisar");

  const { data: subs } = await sb.from("push_inscricoes").select("endpoint, p256dh, auth").eq("motoboy_id", s.motoboy_id);
  const n = s.pedidos?.length || 0;
  const payload = JSON.stringify({
    title: "Sua vez! 🛵",
    body: `Saída pronta com ${n} entrega${n > 1 ? "s" : ""}. Pegue no balcão.`,
    tag: "saida-" + s.id,
    url: "motoboy.html",
  });

  let enviados = 0;
  for (const sub of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { TTL: 600, urgency: "high" });
      enviados++;
    } catch (e) {
      const code = (e as { statusCode?: number })?.statusCode;
      if (code === 404 || code === 410) await sb.from("push_inscricoes").delete().eq("endpoint", sub.endpoint);
      else console.error("falha ao avisar", code, e);
    }
  }
  return new Response(JSON.stringify({ enviados }), { headers: { "Content-Type": "application/json" } });
});
