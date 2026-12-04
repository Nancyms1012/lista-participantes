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

// PUT /api/pagos (solo admin). Dos usos:
//   { id, monto }            -> guarda el monto a pagar en colones (entero; vacío o null lo borra)
//   { id | ids, pagado }     -> marca o desmarca como PAGADO uno o varios envíos (guarda la fecha)
export async function onRequestPut({ request, env }) {
  const fallo = verificarAdmin(request, env);
  if (fallo) return fallo;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Datos inválidos." }, 400);
  }

  // ---- Marcar como pagado / pendiente (uno o varios)
  if (typeof body.pagado === "boolean") {
    const ids = Array.isArray(body.ids) ? body.ids : [body.id];
    if (!ids.length || ids.length > 1000 || !ids.every((x) => /^[0-9a-f-]{36}$/.test(String(x)))) {
      return json({ error: "Identificador inválido." }, 400);
    }
    const fecha = new Date().toISOString();
    const resultado = {};
    for (const id of ids) {
      const key = `pago:${id}`;
      const actual = await env.PARTICIPANTES.get(key, "json");
      if (!actual) continue;
      const registro = { ...actual };
      if (body.pagado) {
        // si ya estaba pagado se conserva la fecha original
        registro.pagado = true;
        registro.fechaPago = actual.pagado && actual.fechaPago ? actual.fechaPago : fecha;
      } else {
        delete registro.pagado;
        delete registro.fechaPago;
      }
      await env.PARTICIPANTES.put(key, JSON.stringify(registro), { metadata: registro });
      resultado[id] = { pagado: !!registro.pagado, fechaPago: registro.fechaPago || null };
    }
    if (!Object.keys(resultado).length) return json({ error: "Esos registros ya no existen. Actualizá la lista." }, 404);
    return json({ ok: true, actualizados: resultado });
  }

  // ---- Monto en colones (solo si la petición trae "monto" de forma explícita)
  if (!Object.prototype.hasOwnProperty.call(body, "monto")) {
    return json({ error: "Petición incompleta: falta el monto o el estado de pago." }, 400);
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
