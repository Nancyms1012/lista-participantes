import { json, verificarAdmin, listarPagos } from "./_util.js";

const LLAVE_CONFIG = "pagos-config"; // monto recibido y nota (un solo registro)

// Interpreta un monto en colones. Solo enteros: se aceptan separadores de miles
// (150.000 / 150,000 / 150 000) pero NO decimales. Vacío o null = sin monto.
// Devuelve { valor: number|null } o { error }.
function parseMonto(crudo) {
  if (crudo === null || crudo === undefined || String(crudo).trim() === "") return { valor: null };
  const texto = String(crudo).replace(/[₡\s]/g, "");
  let limpio = null;
  if (/^\d{1,10}$/.test(texto)) limpio = texto;
  else if (/^\d{1,3}([.,]\d{3})+$/.test(texto)) limpio = texto.replace(/[.,]/g, "");
  if (limpio === null || limpio.length > 10) {
    return { error: "El monto debe ser un número entero de colones, sin decimales (ej. 25000 o 25.000)." };
  }
  const valor = Number(limpio);
  if (valor > 1_000_000_000) return { error: "El monto es demasiado grande." };
  return { valor };
}

// GET /api/pagos  -> lista de datos de pago (solo admin)
export async function onRequestGet({ request, env }) {
  const fallo = verificarAdmin(request, env);
  if (fallo) return fallo;
  if (!env.PARTICIPANTES) return json({ error: "Falta conectar el KV 'PARTICIPANTES' en Cloudflare." }, 500);
  const config = (await env.PARTICIPANTES.get(LLAVE_CONFIG, "json")) || {};
  return json({ pagos: await listarPagos(env), config });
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

  // ---- "Otros": un monto aparte (no pertenece a ninguna persona) con su detalle
  if (Object.prototype.hasOwnProperty.call(body, "otros") || Object.prototype.hasOwnProperty.call(body, "otrosNota")) {
    const actual = (await env.PARTICIPANTES.get(LLAVE_CONFIG, "json")) || {};
    const config = { ...actual };
    if (Object.prototype.hasOwnProperty.call(body, "otros")) {
      const m = parseMonto(body.otros);
      if (m.error) return json({ error: m.error }, 400);
      if (m.valor === null) delete config.otros;
      else config.otros = m.valor;
    }
    if (Object.prototype.hasOwnProperty.call(body, "otrosNota")) {
      const nota = String(body.otrosNota ?? "")
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200);
      if (nota) config.otrosNota = nota;
      else delete config.otrosNota;
    }
    config.fecha = new Date().toISOString();
    await env.PARTICIPANTES.put(LLAVE_CONFIG, JSON.stringify(config));
    return json({ ok: true, config });
  }

  // ---- Monto recibido (lo que otra persona nos deposita para repartir) y su detalle
  if (Object.prototype.hasOwnProperty.call(body, "recibido")) {
    const m = parseMonto(body.recibido);
    if (m.error) return json({ error: m.error }, 400);
    const actual = (await env.PARTICIPANTES.get(LLAVE_CONFIG, "json")) || {};
    const config = { ...actual };
    if (m.valor === null) delete config.recibido;
    else config.recibido = m.valor;
    if (Object.prototype.hasOwnProperty.call(body, "nota")) {
      const nota = String(body.nota ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (nota) config.nota = nota;
      else delete config.nota;
    }
    config.fecha = new Date().toISOString();
    await env.PARTICIPANTES.put(LLAVE_CONFIG, JSON.stringify(config));
    return json({ ok: true, config });
  }
  // Solo la nota (sin tocar el monto)
  if (Object.prototype.hasOwnProperty.call(body, "nota") && !Object.prototype.hasOwnProperty.call(body, "id") && !Object.prototype.hasOwnProperty.call(body, "ids")) {
    const actual = (await env.PARTICIPANTES.get(LLAVE_CONFIG, "json")) || {};
    const config = { ...actual };
    const nota = String(body.nota ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (nota) config.nota = nota;
    else delete config.nota;
    config.fecha = new Date().toISOString();
    await env.PARTICIPANTES.put(LLAVE_CONFIG, JSON.stringify(config));
    return json({ ok: true, config });
  }

  // ---- Cuenta de origen de la transferencia (quién o desde dónde se pagó): uno o varios envíos
  if (Object.prototype.hasOwnProperty.call(body, "origen")) {
    const ids = Array.isArray(body.ids) ? body.ids : [body.id];
    if (!ids.length || ids.length > 1000 || !ids.every((x) => /^[0-9a-f-]{36}$/.test(String(x)))) {
      return json({ error: "Identificador inválido." }, 400);
    }
    const origen = String(body.origen ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (origen.length > 60) return json({ error: "El nombre de la cuenta es demasiado largo (máximo 60 caracteres)." }, 400);
    const resultado = {};
    for (const id of ids) {
      const key = `pago:${id}`;
      const actual = await env.PARTICIPANTES.get(key, "json");
      if (!actual) continue;
      const registro = { ...actual };
      if (origen) registro.origen = origen;
      else delete registro.origen;
      await env.PARTICIPANTES.put(key, JSON.stringify(registro), { metadata: registro });
      resultado[id] = origen || null;
    }
    if (!Object.keys(resultado).length) return json({ error: "Esos registros ya no existen. Actualizá la lista." }, 404);
    return json({ ok: true, actualizados: resultado });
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

  const m = parseMonto(body.monto);
  if (m.error) return json({ error: m.error }, 400);
  const monto = m.valor;

  const key = `pago:${id}`;
  const actual = await env.PARTICIPANTES.get(key, "json");
  if (!actual) return json({ error: "Ese registro ya no existe. Actualizá la lista." }, 404);

  const registro = { ...actual };
  if (monto === null) delete registro.monto;
  else registro.monto = monto;

  await env.PARTICIPANTES.put(key, JSON.stringify(registro), { metadata: registro });
  return json({ ok: true, monto });
}
