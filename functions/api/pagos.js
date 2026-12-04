import { json, verificarAdmin, listarPagos } from "./_util.js";

// GET /api/pagos  -> lista de datos de pago (solo admin)
export async function onRequestGet({ request, env }) {
  const fallo = verificarAdmin(request, env);
  if (fallo) return fallo;
  if (!env.PARTICIPANTES) return json({ error: "Falta conectar el KV 'PARTICIPANTES' en Cloudflare." }, 500);
  return json({ pagos: await listarPagos(env) });
}

// DELETE /api/pagos?id=...  -> elimina un registro (solo admin)
export async function onRequestDelete({ request, env }) {
  const fallo = verificarAdmin(request, env);
  if (fallo) return fallo;
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "Identificador inválido." }, 400);
  await env.PARTICIPANTES.delete(`pago:${id}`);
  return json({ ok: true });
}

// PUT /api/pagos  { id, monto }  -> guarda el monto a pagar (en colones) de un envío (solo admin)
// monto: número entero de colones (0 a 1.000.000.000). Vacío o null borra el monto.
export async function onRequestPut({ request, env }) {
  const fallo = verificarAdmin(request, env);
  if (fallo) return fallo;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Datos inválidos." }, 400);
  }

  const id = String(body.id ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "Identificador inválido." }, 400);

  let monto = null;
  const crudo = body.monto;
  if (crudo !== null && crudo !== undefined && String(crudo).trim() !== "") {
    // Solo enteros. Se aceptan separadores de miles (150.000 / 150,000 / 150 000) pero NO decimales.
    const texto = String(crudo).replace(/[₡\s]/g, "");
    let limpio = null;
    if (/^\d{1,10}$/.test(texto)) limpio = texto;
    else if (/^\d{1,3}([.,]\d{3})+$/.test(texto)) limpio = texto.replace(/[.,]/g, "");
    if (limpio === null || limpio.length > 10) {
      return json({ error: "El monto debe ser un número entero de colones, sin decimales (ej. 25000 o 25.000)." }, 400);
    }
    monto = Number(limpio);
    if (monto > 1_000_000_000) return json({ error: "El monto es demasiado grande." }, 400);
  }

  const key = `pago:${id}`;
  const actual = await env.PARTICIPANTES.get(key, "json");
  if (!actual) return json({ error: "Ese registro ya no existe. Actualizá la lista." }, 404);

  const registro = { ...actual };
  if (monto === null) delete registro.monto;
  else registro.monto = monto;

  await env.PARTICIPANTES.put(key, JSON.stringify(registro), { metadata: registro });
  return json({ ok: true, monto });
}
