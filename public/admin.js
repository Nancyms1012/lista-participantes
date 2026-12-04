(function () {
  const $ = (id) => document.getElementById(id);
  let clave = sessionStorage.getItem("adminClave") || "";
  let datos = [];
  let asignacion = null;
  let pagos = [];
  let pagosConfig = {}; // monto recibido y detalle (se guardan en el servidor)
  let pagosVisibles = []; // envíos que se ven en la tabla (según filtros)
  let cruce = { porCedula: {}, porPago: {} }; // resultado del cruce participantes <-> pagos
  let editando = null; // cédula de la fila que se está editando
  const TALLAS = ["S", "M", "L", "XL", "2XL"];
  const REGEX_NOMBRE = /^\p{L}+(?:[ '’-]+\p{L}+)*$/u;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const fechaTexto = (iso) =>
    new Date(iso).toLocaleString("es-CR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Costa_Rica" });

  const puestoDe = (p) => (asignacion && asignacion.mapa && asignacion.mapa[p.cedula]) || "";

  // Lugar de cada puesto (se muestra junto al título en la pestaña Cuadros).
  // Para cambiarlos, editá este objeto: la clave es el número de puesto.
  const LUGARES_PUESTO = {
    1: "León XIII",
    2: "Guadalupe",
    3: "Zapote",
    4: "Plaza América",
    5: "Pavas",
    6: "Paseo Colón / Parque Central",
    7: "Paseo Colón / Parque Central",
  };

  async function api(url, opts = {}) {
    const res = await fetch(url, { ...opts, headers: { "X-Admin-Password": clave, ...(opts.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Error"), { status: res.status });
    return data;
  }

  async function cargar() {
    const data = await api("/api/participantes");
    datos = data.participantes;
    asignacion = data.asignacion || null;
    recalcularCruce();
    if (editando && !datos.some((p) => p.cedula === editando)) editando = null;
    $("login-box").classList.add("oculto");
    $("panel").classList.remove("oculto");
    pintar();
    cargarPagos();
  }

  // ---- Pestaña Pagos ----
  async function cargarPagos() {
    try {
      const r = await api("/api/pagos");
      pagos = r.pagos || [];
      pagosConfig = r.config || {};
    } catch {
      pagos = [];
    }
    recalcularCruce();
    pintar();
    pintarPagos();
    // campos de "monto recibido" (sin pisar lo que se esté escribiendo)
    if (document.activeElement !== $("monto-recibido")) $("monto-recibido").value = Number.isFinite(pagosConfig.recibido) ? pagosConfig.recibido : "";
    if (document.activeElement !== $("nota-recibido")) $("nota-recibido").value = pagosConfig.nota || "";
    if (document.activeElement !== $("monto-otros")) $("monto-otros").value = Number.isFinite(pagosConfig.otros) ? pagosConfig.otros : "";
    if (document.activeElement !== $("nota-otros")) $("nota-otros").value = pagosConfig.otrosNota || "";
  }

  // ---- Cruce participantes <-> pagos (por nombre) ----
  function recalcularCruce() {
    cruce = window.cruzarPagos ? window.cruzarPagos(datos, pagos) : { porCedula: {}, porPago: {} };
  }
  const estadoPago = (p) => (cruce.porCedula[p.cedula] ? cruce.porCedula[p.cedula].estado : "no");
  const metodosDe = (lista) => [...new Set(lista.map((x) => metodoTexto(x.metodo)))].join(" + ");
  function celdaPago(p) {
    const c = cruce.porCedula[p.cedula];
    if (!c) return '<span class="pago-no">Sin enviar</span>';
    if (c.estado === "si") return `<span class="pago-si">✅ ${esc(metodosDe(c.pagos))}</span>`;
    const quien = c.pagos.map((x) => x.nombre).join(", ");
    return `<span class="pago-posible" title="Datos enviados por: ${esc(quien)}. Revisá si es la misma persona.">🟡 Posible: ${esc(quien)}</span>`;
  }
  // Puesto(s) de la(s) persona(s) inscrita(s) que coincide(n) con este envío de pago
  function puestosDePago(pg) {
    const c = cruce.porPago[pg.id];
    if (!c) return [];
    return [...new Set(c.participantes.map((x) => puestoDe(x)).filter(Boolean))].sort((a, b) => a - b);
  }
  function celdaPuestoPago(pg) {
    const c = cruce.porPago[pg.id];
    if (!c) return "—";
    const ps = puestosDePago(pg);
    if (!ps.length) return '<span class="pago-no" title="La persona aún no tiene puesto asignado">Sin puesto</span>';
    const txt = ps.join(", ");
    return c.estado === "si"
      ? esc(txt)
      : `<span class="pago-posible" title="Coincidencia posible: revisá que sea la misma persona">${esc(txt)} 🟡</span>`;
  }
  function celdaInscrito(pg) {
    const c = cruce.porPago[pg.id];
    if (!c) return '<span class="pago-no" title="Ningún inscrito tiene este nombre. Puede que escribió otro nombre o aún no se registra.">⚠ No aparece</span>';
    const nombres = c.participantes.map((x) => x.nombre).join(", ");
    return c.estado === "si"
      ? `<span class="pago-si">✅ ${esc(nombres)}</span>`
      : `<span class="pago-posible" title="Coincidencia parcial: revisá si es la misma persona.">🟡 Posible: ${esc(nombres)}</span>`;
  }

  const metodoTexto = (m) => (m === "sinpe" ? "SINPE Móvil" : "IBAN");
  function valorTexto(p) {
    // IBAN en bloques de 4 para leerlo mejor
    return p.metodo === "iban" ? p.valor.replace(/(.{4})/g, "$1 ").trim() : p.valor;
  }
  // Ordena los envíos de pago según el selector (fecha, puesto o nombre).
  // Por puesto: 1, 2, 3... y al final los que no tienen puesto o no coinciden con ningún inscrito.
  function ordenarPagos(lista) {
    const modo = $("orden-pagos").value;
    const copia = [...lista];
    const porNombre = (a, b) => a.nombre.localeCompare(b.nombre, "es");
    if (modo === "nombre") return copia.sort(porNombre);
    if (modo === "puesto") {
      const clave = (p) => {
        const ps = puestosDePago(p);
        return ps.length ? ps[0] : Infinity;
      };
      return copia.sort((a, b) => {
        const ka = clave(a), kb = clave(b);
        if (ka === kb) return porNombre(a, b);
        return ka - kb; // Infinity al final
      });
    }
    return copia; // fecha: ya vienen por orden de envío
  }
  const colones = (n) => "₡" + Number(n || 0).toLocaleString("es-CR");
  const montoDe = (p) => (Number.isFinite(p.monto) ? p.monto : 0);

  // Cuentas desde las que se transfirió (las que ya se escribieron al menos una vez)
  const origenesUsados = () => [...new Set(pagos.map((p) => p.origen).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
  function refrescarOpcionesOrigen() {
    const sel = $("filtro-origen");
    const actual = sel.value;
    sel.innerHTML =
      '<option value="">Todas las cuentas</option>' +
      origenesUsados().map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("") +
      '<option value="__sin__">Sin cuenta anotada</option>';
    sel.value = [...sel.options].some((o) => o.value === actual) ? actual : "";
  }
  function refrescarListaOrigenes() {
    $("lista-origenes").innerHTML = origenesUsados().map((o) => `<option value="${esc(o)}"></option>`).join("");
  }

  // ¿Este envío pasa el filtro de puesto?
  function pasaFiltroPuesto(p, fp) {
    if (!fp) return true;
    const c = cruce.porPago[p.id];
    if (fp === "sin-inscripcion") return !c;
    const ps = puestosDePago(p);
    if (fp === "sin-puesto") return !!c && ps.length === 0;
    return ps.map(String).includes(fp);
  }

  // Cuánto se transfirió desde cada cuenta y cuántos pagados no tienen cuenta anotada
  function chipsOrigen() {
    const porCuenta = {};
    pagos.forEach((p) => {
      if (!p.origen) return;
      const o = (porCuenta[p.origen] = porCuenta[p.origen] || { monto: 0, n: 0 });
      o.monto += montoDe(p);
      o.n++;
    });
    const nombres = Object.keys(porCuenta).sort((a, b) => a.localeCompare(b, "es"));
    const sinCuenta = pagos.filter((p) => p.pagado && !p.origen).length;
    return (
      nombres.map((n) => `<span class="chip chip-total chip-origen">📤 ${esc(n)}: <b>${colones(porCuenta[n].monto)}</b> <small>(${porCuenta[n].n})</small></span>`).join("") +
      (sinCuenta ? `<span class="chip chip-total chip-falta">⚠ Pagados sin cuenta anotada: <b>${sinCuenta}</b></span>` : "")
    );
  }

  // Comparación entre lo que se recibió y lo que hay que pagar
  function chipsRecibido(totalPagado) {
    const rec = pagosConfig.recibido;
    if (!Number.isFinite(rec)) {
      return '<span class="chip chip-total chip-nota">Anotá el monto recibido para ver el saldo disponible.</span>';
    }
    const saldo = rec - totalPagado; // lo que queda en mano después de lo ya pagado
    const chipSaldo =
      saldo >= 0
        ? `<span class="chip chip-total chip-sel">🏦 Saldo disponible: <b>${colones(saldo)}</b></span>`
        : `<span class="chip chip-total chip-falta">⚠ Pagado de más que lo recibido: <b>${colones(-saldo)}</b></span>`;
    return `<span class="chip chip-total">📥 Recibido: <b>${colones(rec)}</b></span>` + chipSaldo;
  }
  function actualizarTotalesPagos() {
    const total = pagos.reduce((s, p) => s + montoDe(p), 0);
    const conMonto = pagos.filter((p) => montoDe(p) > 0).length;
    const pagadosL = pagos.filter((p) => p.pagado);
    const totalPagado = pagadosL.reduce((s, p) => s + montoDe(p), 0);
    const pendientesL = pagos.filter((p) => !p.pagado);
    const totalPend = pendientesL.reduce((s, p) => s + montoDe(p), 0);
    const filtrando = pagosVisibles.length !== pagos.length;
    const visibles = pagosVisibles.reduce((s, p) => s + montoDe(p), 0);
    const fila1 =
      `<span class="chip chip-total">💰 Total a pagar: <b>${colones(total)}</b> <small>(${conMonto} de ${pagos.length} con monto)</small></span>` +
      `<span class="chip chip-total chip-sel">✅ Ya pagado: <b>${colones(totalPagado)}</b> <small>(${pagadosL.length})</small></span>` +
      `<span class="chip chip-total chip-pend">⏳ Pendiente: <b>${colones(totalPend)}</b> <small>(${pendientesL.length})</small></span>`;
    const fila2 = chipsRecibido(totalPagado);
    // "Otros": monto aparte que se suma al total general (no es de ninguna persona)
    const otros = Number.isFinite(pagosConfig.otros) ? pagosConfig.otros : 0;
    $("otros-resumen").textContent = otros > 0 ? "· " + colones(otros) : "";
    const filaOtros =
      otros > 0
        ? `<span class="chip chip-total">➕ Otros: <b>${colones(otros)}</b>${pagosConfig.otrosNota ? ` <small>(${esc(pagosConfig.otrosNota)})</small>` : ""}</span>` +
          `<span class="chip chip-total chip-sel">💰 Total general (personas + otros): <b>${colones(total + otros)}</b></span>`
        : "";
    const fila3 = chipsOrigen(); // cuentas desde las que se transfirió
    const fila4 = filtrando
      ? `<span class="chip chip-total">Lo que se ve: <b>${colones(visibles)}</b> <small>(${pagosVisibles.length})</small></span>`
      : "";
    $("pagos-totales").innerHTML =
      `<div class="fila-totales una-linea">${fila1}</div>` +
      `<div class="fila-totales">${fila2}</div>` +
      (filaOtros ? `<div class="fila-totales">${filaOtros}</div>` : "");
    $("pagos-cuentas").innerHTML =
      (fila3 ? `<div class="fila-totales">${fila3}</div>` : "") +
      (fila4 ? `<div class="fila-totales">${fila4}</div>` : "");
    const todos = $("sel-todos-pagos");
    const marcados = pagosVisibles.filter((p) => p.pagado).length;
    todos.checked = pagosVisibles.length > 0 && marcados === pagosVisibles.length;
    todos.indeterminate = marcados > 0 && marcados < pagosVisibles.length;
  }

  function pintarPagos() {
    $("pagos-enlace").textContent = location.origin + "/pago.html";
    const q = $("buscar-pagos").value.trim().toLowerCase().replace(/\s/g, "");
    const fm = $("filtro-metodo").value;
    const fe = $("filtro-estado-pago").value;

    // Opciones del filtro por cuenta de origen
    refrescarOpcionesOrigen();
    const selO = $("filtro-origen");
    const fo = selO.value;
    refrescarListaOrigenes();

    // Opciones del filtro por puesto (una por cada puesto creado)
    const selP = $("filtro-puesto-pagos");
    const actualP = selP.value;
    const totalPuestos = asignacion ? asignacion.puestos || 0 : 0;
    let opts = '<option value="">Todos los puestos</option>';
    for (let n = 1; n <= totalPuestos; n++) opts += `<option value="${n}">Puesto ${n}</option>`;
    opts += '<option value="sin-puesto">Sin puesto asignado</option><option value="sin-inscripcion">No aparece en inscritos</option>';
    selP.innerHTML = opts;
    selP.value = [...selP.options].some((o) => o.value === actualP) ? actualP : "";
    const fp = selP.value;

    const filas = ordenarPagos(
      pagos.filter(
        (p) =>
          (!fm || p.metodo === fm) &&
          pasaFiltroPuesto(p, fp) &&
          (!fe || (fe === "pagado" ? !!p.pagado : !p.pagado)) &&
          (!fo || (fo === "__sin__" ? !p.origen : p.origen === fo)) &&
          (!q || p.nombre.toLowerCase().replace(/\s/g, "").includes(q) || p.valor.toLowerCase().includes(q))
      )
    );
    pagosVisibles = filas;

    const nS = pagos.filter((p) => p.metodo === "sinpe").length;
    const nI = pagos.filter((p) => p.metodo === "iban").length;
    $("pagos-resumen").innerHTML =
      `<span class="chip">Total: <b>${pagos.length}</b></span><span class="chip">SINPE Móvil: <b>${nS}</b></span><span class="chip">IBAN: <b>${nI}</b></span>` +
      (pagos.some((p) => !cruce.porPago[p.id])
        ? `<span class="chip chip-alerta">⚠ Sin inscripción: <b>${pagos.filter((p) => !cruce.porPago[p.id]).length}</b></span>`
        : "");

    $("cuerpo-pagos").innerHTML = filas.length
      ? filas
          .map(
            (p, i) => `<tr${p.pagado ? ' class="pagada"' : ""}>
        <td data-label="Pagado" title="${p.pagado && p.fechaPago ? "Pagado el " + esc(fechaTexto(p.fechaPago)) : "Marcá cuando ya se le pagó"}"><input type="checkbox" data-pagado-id="${esc(p.id)}" aria-label="Pagado a ${esc(p.nombre)}"${p.pagado ? " checked" : ""}></td>
        <td data-label="#">${i + 1}</td>
        <td data-label="Nombre">${esc(p.nombre)}</td>
        <td data-label="Método"><span class="badge-metodo ${p.metodo}">${metodoTexto(p.metodo)}</span></td>
        <td data-label="Teléfono / IBAN" class="nw">${esc(valorTexto(p))}</td>
        <td data-label="Inscrito">${celdaInscrito(p)}</td>
        <td data-label="Puesto">${celdaPuestoPago(p)}</td>
        <td data-label="Monto (₡)" class="nw"><span class="monto-wrap">₡<input class="monto-input" inputmode="numeric" autocomplete="off" data-monto-id="${esc(p.id)}" value="${Number.isFinite(p.monto) ? p.monto : ""}" placeholder="0" aria-label="Monto a pagar a ${esc(p.nombre)}"></span></td>
        <td data-label="Transferido desde"><input class="origen-input" list="lista-origenes" maxlength="60" autocomplete="off" data-origen-id="${esc(p.id)}" value="${esc(p.origen || "")}" placeholder="Cuenta…" aria-label="Cuenta desde la que se transfirió a ${esc(p.nombre)}"></td>
        <td data-label="Fecha">${esc(fechaTexto(p.fecha))}</td>
        <td class="acciones"><button class="peligro" data-del-pago="${esc(p.id)}">Eliminar</button></td>
      </tr>`
          )
          .join("")
      : '<tr><td colspan="11">' + (pagos.length ? "Sin resultados." : "Todavía no hay datos de pago enviados.") + "</td></tr>";
    actualizarTotalesPagos();
  }
  function descargarPagosXlsx() {
    const filas = [
      ["Nombre", "Método", "Teléfono / IBAN", "Inscrito", "Puesto", "Monto (₡)", "Pagado", "Fecha de pago", "Transferido desde", "Fecha de envío"],
      ...ordenarPagos(pagos).map((p) => {
        const c = cruce.porPago[p.id];
        const ps = puestosDePago(p);
        return [p.nombre, metodoTexto(p.metodo), p.valor, c ? (c.estado === "si" ? "Sí" : "Posible") : "No", ps.length === 1 ? ps[0] : ps.join(", "), Number.isFinite(p.monto) ? p.monto : "", p.pagado ? "Sí" : "No", p.pagado && p.fechaPago ? fechaExport(p.fechaPago) : "", p.origen || "", fechaExport(p.fecha)];
      }),
    ];
    const bytes = window.crearXlsx({ hoja: "Pagos", anchos: [36, 14, 30, 10, 10, 14, 10, 20, 26, 20], filas });
    descargarArchivo(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `pagos-${hoy()}.xlsx`);
  }


  // Pestaña "Puestos": configuración, resumen y tabla de asignación manual
  function pintarPuestos() {
    const sel = $("filtro-puesto");
    const actual = sel.value;
    const total = asignacion ? asignacion.puestos || 0 : 0;
    const cuenta = {};
    let sinPuesto = 0;
    datos.forEach((p) => {
      const n = puestoDe(p);
      if (n) cuenta[n] = (cuenta[n] || 0) + 1;
      else sinPuesto++;
    });

    let opts = '<option value="">Todos</option>';
    for (let n = 1; n <= total; n++) opts += `<option value="${n}">Puesto ${n}</option>`;
    if (total) opts += '<option value="sin">Sin puesto</option>';
    sel.innerHTML = opts;
    sel.value = [...sel.options].some((o) => o.value === actual) ? actual : "";

    if (!total) {
      $("grupos-estado").textContent = "Todavía no se han creado los puestos. Indicá la cantidad y tocá «Guardar puestos».";
      $("resumen-puestos").innerHTML = "";
    } else {
      if (document.activeElement !== $("num-puestos")) $("num-puestos").value = total;
      if (asignacion.tamano && document.activeElement !== $("tamano")) $("tamano").value = asignacion.tamano;

      const cap = asignacion.tamano || 0;
      const excedidos = Object.keys(cuenta).filter((n) => cap && cuenta[n] > cap);
      $("grupos-estado").textContent =
        `${total} puesto${total === 1 ? "" : "s"}` + (cap ? ` de hasta ${cap} personas` : "") + ". " +
        (sinPuesto ? `${sinPuesto} persona${sinPuesto === 1 ? "" : "s"} sin puesto.` : "Todas las personas tienen puesto.") +
        (excedidos.length ? ` ⚠ Puesto${excedidos.length === 1 ? "" : "s"} con más de ${cap}: ${excedidos.join(", ")}.` : "");

      let chips = "";
      for (let n = 1; n <= total; n++) {
        const c = cuenta[n] || 0;
        const clase = cap && c > cap ? "chip puesto excede" : "chip puesto";
        chips += `<span class="${clase}">Puesto ${n}: <b>${c}</b>${cap ? " / " + cap : ""}</span>`;
      }
      $("resumen-puestos").innerHTML = chips;
    }

    // Tabla de asignación manual
    const q = $("buscar-puestos").value.trim().toLowerCase();
    const fp = sel.value;
    const filas = datos.filter(
      (p) =>
        (!q || p.cedula.includes(q) || p.nombre.toLowerCase().includes(q)) &&
        (!fp || (fp === "sin" ? !puestoDe(p) : String(puestoDe(p)) === fp))
    );
    $("cuerpo-puestos").innerHTML = total
      ? filas
          .map((p, i) => `<tr><td>${i + 1}</td><td class="nw">${esc(p.cedula)}</td><td>${esc(p.nombre)}</td><td>${selectorPuesto(p)}</td></tr>`)
          .join("")
      : '<tr><td colspan="4">Creá los puestos para poder asignar personas.</td></tr>';
  }

  // Selector de puesto para una fila
  function selectorPuesto(p) {
    const total = asignacion ? asignacion.puestos || 0 : 0;
    if (!total) return "—";
    const actual = puestoDe(p);
    let o = `<option value=""${actual ? "" : " selected"}>—</option>`;
    for (let n = 1; n <= total; n++) o += `<option value="${n}"${n === actual ? " selected" : ""}>${n}</option>`;
    return `<select class="sel-puesto" data-puesto-de="${esc(p.cedula)}" aria-label="Puesto de ${esc(p.nombre)}">${o}</select>`;
  }

  // Pestaña "Cuadros": un cuadro por puesto con los nombres de cada persona
  function pintarCuadros() {
    const total = asignacion ? asignacion.puestos || 0 : 0;
    const cont = $("cuadros");
    if (!total) {
      $("cuadros-info").textContent = "";
      cont.innerHTML = '<p class="ayuda">Todavía no se han creado los puestos. Creálos en la pestaña «Puestos de asistencia».</p>';
      return;
    }

    // Agrupar nombres por puesto, ordenados alfabéticamente
    const grupos = {};
    for (let n = 1; n <= total; n++) grupos[n] = [];
    datos.forEach((p) => {
      const n = puestoDe(p);
      if (n && grupos[n]) grupos[n].push({ nombre: p.nombre, talla: p.talla });
    });
    Object.values(grupos).forEach((lista) => lista.sort((a, b) => a.nombre.localeCompare(b.nombre, "es")));

    const cap = asignacion.tamano || 0;
    const asignados = datos.reduce((s, p) => s + (puestoDe(p) ? 1 : 0), 0);
    $("cuadros-info").textContent = `${total} puestos · ${asignados} de ${datos.length} personas asignadas`;

    let html = "";
    for (let n = 1; n <= total; n++) {
      const lista = grupos[n];
      const lleno = cap && lista.length > cap ? " excede" : "";
      const filas = lista.length
        ? '<ol class="cuadro-lista">' +
          lista.map((x) => `<li><span class="cuadro-talla">${esc(x.talla)}</span><span class="cuadro-nombre">${esc(x.nombre)}</span></li>`).join("") +
          "</ol>"
        : '<p class="cuadro-vacio">Sin personas asignadas</p>';
      // Resumen de tallas del puesto (solo se ve al imprimir)
      const porTalla = {};
      lista.forEach((x) => (porTalla[x.talla] = (porTalla[x.talla] || 0) + 1));
      const resumen = TALLAS.filter((t) => porTalla[t])
        .map((t) => `${t}: <b>${porTalla[t]}</b>`)
        .join(" · ");
      const pie = lista.length ? `<footer class="cuadro-tallas">Camisetas: ${resumen}</footer>` : "";
      html += `<section class="cuadro${lleno}">
        <header class="cuadro-head">
          <span class="cuadro-titulos">
            <span class="cuadro-titulo">Puesto ${n}</span>
            ${LUGARES_PUESTO[n] ? `<span class="cuadro-lugar">${esc(LUGARES_PUESTO[n])}</span>` : ""}
          </span>
          <span class="cuadro-conteo">${lista.length}${cap ? " / " + cap : ""}</span>
        </header>
        ${filas}
        ${pie}
      </section>`;
    }
    cont.innerHTML = html;
  }

  function pintar() {
    pintarPuestos();
    pintarCuadros();
    const q = $("buscar").value.trim().toLowerCase();
    const fpago = $("filtro-pago").value;
    const filtrados = datos.filter(
      (p) =>
        (!q || p.cedula.includes(q) || p.nombre.toLowerCase().includes(q) || p.telefono.includes(q)) &&
        (!fpago || estadoPago(p) === fpago)
    );

    $("total-num").textContent = datos.length;
    $("total-label").textContent = datos.length === 1 ? "persona registrada" : "personas registradas";
    if (filtrados.length !== datos.length) $("total-label").textContent += ` (mostrando ${filtrados.length})`;

    // Resumen de tallas (para saber cuántas camisetas pedir)
    const cuenta = {};
    datos.forEach((p) => {
      cuenta[p.talla] = (cuenta[p.talla] || 0) + 1;
    });
    const orden = ["S", "M", "L", "XL", "2XL"];
    const claves = Object.keys(cuenta).sort((a, b) => {
      const ia = orden.indexOf(a), ib = orden.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.localeCompare(b);
    });
    const nSi = datos.filter((p) => estadoPago(p) === "si").length;
    const nPos = datos.filter((p) => estadoPago(p) === "posible").length;
    $("resumen-pagos-part").innerHTML = pagos.length || datos.length
      ? `<span class="chip chip-pago">✅ Con pago enviado: <b>${nSi}</b></span>` +
        (nPos ? `<span class="chip chip-pago">🟡 Posibles: <b>${nPos}</b></span>` : "") +
        `<span class="chip chip-pago">Sin enviar: <b>${datos.length - nSi - nPos}</b></span>`
      : "";
    $("resumen").innerHTML = claves.map((k) => `<span class="chip">${esc(k)}: <b>${cuenta[k]}</b></span>`).join("");

    $("cuerpo").innerHTML = filtrados
      .map((p, i) => {
        if (p.cedula === editando) {
          const opts = TALLAS.map((t) => `<option${t === p.talla ? " selected" : ""}>${t}</option>`).join("");
          return `<tr class="editando">
            <td data-label="#">${i + 1}</td>
            <td data-label="Cédula"><input class="ed" id="ed-cedula" inputmode="numeric" value="${esc(p.cedula)}"></td>
            <td data-label="Nombre"><input class="ed" id="ed-nombre" value="${esc(p.nombre)}"></td>
            <td data-label="Teléfono"><input class="ed" id="ed-telefono" inputmode="numeric" value="${esc(p.telefono)}"></td>
            <td data-label="Talla"><select class="ed" id="ed-talla">${opts}</select></td>
            <td data-label="Puesto">${esc(puestoDe(p) || "—")}</td>
            <td data-label="Pago">${celdaPago(p)}</td>
            <td data-label="Fecha">${esc(fechaTexto(p.fecha))}</td>
            <td class="acciones">
              <button data-guardar="${esc(p.cedula)}">Guardar</button>
              <button class="secundario" data-cancelar="1">Cancelar</button>
            </td>
          </tr>`;
        }
        const nombreMalo = !REGEX_NOMBRE.test(p.nombre);
        return `<tr>
          <td data-label="#">${i + 1}</td>
          <td data-label="Cédula" class="nw">${esc(p.cedula)}</td>
          <td data-label="Nombre"${nombreMalo ? ' class="aviso" title="El nombre tiene caracteres que no son letras"' : ""}>${esc(p.nombre)}${nombreMalo ? " ⚠" : ""}</td>
          <td data-label="Teléfono" class="nw">${esc(p.telefono)}</td>
          <td data-label="Talla">${esc(p.talla)}</td>
          <td data-label="Puesto">${esc(puestoDe(p) || "—")}</td>
          <td data-label="Pago">${celdaPago(p)}</td>
          <td data-label="Fecha">${esc(fechaTexto(p.fecha))}</td>
          <td class="acciones">
            <button class="secundario" data-edit="${esc(p.cedula)}">Editar</button>
            <button class="peligro" data-del="${esc(p.cedula)}">Eliminar</button>
          </td>
        </tr>`;
      })
      .join("");
  }

  // ---- Exportación ----
  const ENCABEZADO = ["Cédula", "Nombre completo", "Teléfono", "Talla", "Puesto", "Pago enviado", "Método de pago", "Fecha de registro"];

  // Fecha sin coma para que no rompa las columnas del CSV: "3/11/26 4:01 a. m."
  const fechaExport = (iso) => fechaTexto(iso).replace(", ", " ");

  // Filas para exportar (con el mismo contenido en Excel y CSV). Si hay puestos, ordenadas por puesto.
  function filasExportar() {
    const base = asignacion && asignacion.puestos
      ? [...datos].sort((a, b) => (puestoDe(a) || 9999) - (puestoDe(b) || 9999))
      : datos;
    return base.map((p) => {
      const est = estadoPago(p);
      const c = cruce.porCedula[p.cedula];
      return [
        p.cedula, p.nombre, p.telefono, p.talla, puestoDe(p) || "",
        est === "si" ? "Sí" : est === "posible" ? "Posible" : "No",
        c ? metodosDe(c.pagos) : "",
        fechaExport(p.fecha),
      ];
    });
  }

  function descargarArchivo(contenido, tipo, nombre) {
    const blob = new Blob([contenido], { type: tipo });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const hoy = () => new Date().toISOString().slice(0, 10);

  // Excel real (.xlsx): se abre igual en cualquier computadora, sin importar el separador regional
  function descargarXlsx() {
    try {
      if (typeof window.crearXlsx !== "function") {
        return alert("No se cargó el generador de Excel. Recargá la página con Ctrl+Shift+R e intentá de nuevo.");
      }
      const filas = [ENCABEZADO, ...filasExportar().map((f) => [f[0], f[1], f[2], f[3], f[4] === "" ? "" : Number(f[4]), f[5], f[6], f[7]])];
      const bytes = window.crearXlsx({ hoja: "Participantes", anchos: [14, 36, 14, 8, 8, 14, 16, 20], filas });
      descargarArchivo(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `participantes-${hoy()}.xlsx`);
    } catch (err) {
      alert("No se pudo generar el Excel: " + err.message + "\nProbá con el botón CSV.");
    }
  }

  // CSV separado por comas (formato estándar) con BOM para conservar tildes
  function celdaCsv(v) {
    let s = String(v ?? "");
    if (/^([=@\t\r]|[+\-](?!\d))/.test(s)) s = "'" + s; // evita fórmulas en Excel (sin tocar teléfonos como +506…)
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function descargarCsv() {
    const csv = "\uFEFF" + [ENCABEZADO, ...filasExportar()].map((f) => f.map(celdaCsv).join(",")).join("\r\n");
    descargarArchivo(csv, "text/csv;charset=utf-8", `participantes-${hoy()}.csv`);
  }

  $("login").addEventListener("submit", async (e) => {
    e.preventDefault();
    clave = $("clave").value;
    try {
      await cargar();
      sessionStorage.setItem("adminClave", clave);
    } catch (err) {
      $("login-msg").textContent = err.message;
      $("login-msg").classList.remove("oculto");
    }
  });

  // ---- Agregar participante (admin) ----
  const fa = $("form-agregar");
  const agMsg = (texto, tipo) => {
    $("ag-msg").textContent = texto;
    $("ag-msg").className = "mensaje " + tipo;
  };
  const agLimpiar = () => {
    fa.reset();
    $("ag-msg").className = "mensaje oculto";
  };
  $("agregar").addEventListener("click", () => {
    fa.classList.toggle("oculto");
    if (!fa.classList.contains("oculto")) $("ag-cedula").focus();
  });
  $("ag-cancelar").addEventListener("click", () => {
    agLimpiar();
    fa.classList.add("oculto");
  });
  $("ag-cedula").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/\D/g, "")));
  $("ag-telefono").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/[^\d+]/g, "")));
  $("ag-nombre").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/[^\p{L}\s'’-]/gu, "")));
  fa.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nuevo = {
      cedula: $("ag-cedula").value.trim(),
      nombre: $("ag-nombre").value.replace(/\s+/g, " ").trim(),
      telefono: $("ag-telefono").value.trim(),
      talla: $("ag-talla").value,
    };
    if (!/^\d{7,15}$/.test(nuevo.cedula)) return agMsg("La cédula debe contener solo números.", "error");
    if (nuevo.nombre.length < 5 || !REGEX_NOMBRE.test(nuevo.nombre)) return agMsg("El nombre debe contener solo letras.", "error");
    if (!/^\+?\d{8,15}$/.test(nuevo.telefono.replace(/[\s-]/g, ""))) return agMsg("El teléfono debe tener solo números.", "error");
    if (!nuevo.talla) return agMsg("Elegí la talla de camiseta.", "error");

    $("ag-guardar").disabled = true;
    try {
      await api("/api/participantes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nuevo),
      });
      await cargar();
      agLimpiar();
      agMsg(`✅ ${nuevo.nombre} fue agregado/a. Podés agregar otro.`, "ok");
      $("ag-cedula").focus();
    } catch (err) {
      agMsg(err.message, "error");
    } finally {
      $("ag-guardar").disabled = false;
    }
  });
  $("filtro-puesto-pagos").addEventListener("change", pintarPagos);
  // Monto por persona: el total se actualiza mientras escribís; se guarda al salir del campo o con Enter
  $("cuerpo-pagos").addEventListener("input", (e) => {
    if (!e.target.classList.contains("monto-input")) return;
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10);
    const p = pagos.find((x) => x.id === e.target.dataset.montoId);
    if (!p) return;
    if (e.target.value === "") delete p.monto;
    else p.monto = Number(e.target.value);
    actualizarTotalesPagos();
  });
  $("cuerpo-pagos").addEventListener("keydown", (e) => {
    if (e.target.classList.contains("monto-input") && e.key === "Enter") e.target.blur();
  });
  $("cuerpo-pagos").addEventListener("change", async (e) => {
    const t = e.target;
    if (t.dataset.pagadoId) {
      const p = pagos.find((x) => x.id === t.dataset.pagadoId);
      const nuevo = t.checked;
      t.disabled = true;
      try {
        const r = await api("/api/pagos", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: t.dataset.pagadoId, pagado: nuevo }),
        });
        const dato = r.actualizados && r.actualizados[t.dataset.pagadoId];
        if (p && dato) {
          if (dato.pagado) {
            p.pagado = true;
            p.fechaPago = dato.fechaPago;
          } else {
            delete p.pagado;
            delete p.fechaPago;
          }
        }
        pintarPagos();
      } catch (err) {
        alert("No se pudo guardar: " + err.message);
        await cargarPagos();
      }
      return;
    }
    if (t.classList.contains("monto-input")) {
      t.classList.remove("guardado", "fallo");
      try {
        await api("/api/pagos", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: t.dataset.montoId, monto: t.value }),
        });
        t.classList.add("guardado");
        setTimeout(() => t.classList.remove("guardado"), 1200);
      } catch (err) {
        t.classList.add("fallo");
        alert(err.message);
        await cargarPagos(); // vuelve al valor guardado en el servidor
      }
    }
  });
  // Monto recibido: el total se compara en vivo; se guarda al salir del campo o con Enter
  $("monto-recibido").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10);
    if (e.target.value === "") delete pagosConfig.recibido;
    else pagosConfig.recibido = Number(e.target.value);
    actualizarTotalesPagos();
  });
  $("monto-recibido").addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());
  $("monto-recibido").addEventListener("change", async (e) => {
    const t = e.target;
    t.classList.remove("guardado", "fallo");
    try {
      const r = await api("/api/pagos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recibido: t.value }),
      });
      pagosConfig = r.config || {};
      t.classList.add("guardado");
      setTimeout(() => t.classList.remove("guardado"), 1200);
    } catch (err) {
      t.classList.add("fallo");
      alert("No se pudo guardar: " + err.message);
      await cargarPagos();
    }
  });
  $("nota-recibido").addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());
  $("nota-recibido").addEventListener("change", async (e) => {
    try {
      const r = await api("/api/pagos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nota: e.target.value }),
      });
      pagosConfig = r.config || {};
    } catch (err) {
      alert("No se pudo guardar: " + err.message);
      await cargarPagos();
    }
  });
  $("filtro-origen").addEventListener("change", pintarPagos);
  // Cuenta de origen por persona: se guarda al salir del campo o con Enter
  $("cuerpo-pagos").addEventListener("keydown", (e) => {
    if (e.target.classList.contains("origen-input") && e.key === "Enter") e.target.blur();
  });
  $("cuerpo-pagos").addEventListener("change", async (e) => {
    const t = e.target;
    if (!t.classList.contains("origen-input")) return;
    const p = pagos.find((x) => x.id === t.dataset.origenId);
    const nuevo = t.value.replace(/\s+/g, " ").trim();
    t.classList.remove("guardado", "fallo");
    try {
      await api("/api/pagos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: t.dataset.origenId, origen: nuevo }),
      });
      if (p) {
        if (nuevo) p.origen = nuevo;
        else delete p.origen;
      }
      t.value = nuevo;
      t.classList.add("guardado");
      setTimeout(() => t.classList.remove("guardado"), 1200);
      refrescarListaOrigenes();
      refrescarOpcionesOrigen(); // solo el filtro y los totales: la tabla no se redibuja, así no se pierde el foco
      actualizarTotalesPagos();
    } catch (err) {
      t.classList.add("fallo");
      alert("No se pudo guardar: " + err.message);
      await cargarPagos();
    }
  });
  // Asignar la misma cuenta a todos los envíos que se ven en la tabla
  $("aplicar-origen").addEventListener("click", async () => {
    const origen = $("origen-masivo").value.replace(/\s+/g, " ").trim();
    if (!origen) return avisoPagos("Escribí primero desde qué cuenta se transfirió.", "error");
    if (!pagosVisibles.length) return avisoPagos("No hay envíos en la tabla para asignar.", "error");
    const ok = await confirmarInline(
      `¿Anotar «${origen}» como cuenta de origen de los ${pagosVisibles.length} envíos que se ven en la tabla?`,
      "Sí, anotar"
    );
    if (!ok) return;
    try {
      const r = await api("/api/pagos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: pagosVisibles.map((p) => p.id), origen }),
      });
      let n = 0;
      pagosVisibles.forEach((p) => {
        if (r.actualizados && p.id in r.actualizados) {
          p.origen = origen;
          n++;
        }
      });
      avisoPagos(`✅ «${origen}» anotada en ${n} envío${n === 1 ? "" : "s"}.`, "ok");
      pintarPagos();
    } catch (err) {
      avisoPagos("⚠ No se pudo guardar: " + err.message, "error");
      await cargarPagos();
    }
  });
  // Otros (monto aparte): el total general se actualiza al escribir; se guarda al salir del campo o con Enter
  $("monto-otros").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10);
    if (e.target.value === "") delete pagosConfig.otros;
    else pagosConfig.otros = Number(e.target.value);
    actualizarTotalesPagos();
  });
  $("monto-otros").addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());
  $("monto-otros").addEventListener("change", async (e) => {
    const t = e.target;
    t.classList.remove("guardado", "fallo");
    try {
      const r = await api("/api/pagos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otros: t.value }),
      });
      pagosConfig = r.config || {};
      t.classList.add("guardado");
      setTimeout(() => t.classList.remove("guardado"), 1200);
      actualizarTotalesPagos();
    } catch (err) {
      t.classList.add("fallo");
      alert("No se pudo guardar: " + err.message);
      await cargarPagos();
    }
  });
  $("nota-otros").addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());
  $("nota-otros").addEventListener("change", async (e) => {
    try {
      const r = await api("/api/pagos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otrosNota: e.target.value }),
      });
      pagosConfig = r.config || {};
      actualizarTotalesPagos();
    } catch (err) {
      alert("No se pudo guardar: " + err.message);
      await cargarPagos();
    }
  });
  $("filtro-estado-pago").addEventListener("change", pintarPagos);
  // ---- Avisos dentro de la página (no dependen de los cuadros emergentes del navegador) ----
  let resolverAviso = null;
  let temporizadorAviso = null;
  function ocultarAviso() {
    $("pagos-aviso").className = "aviso-barra oculto";
  }
  function avisoPagos(texto, tipo) {
    clearTimeout(temporizadorAviso);
    const box = $("pagos-aviso");
    box.className = "aviso-barra " + (tipo || "");
    box.textContent = texto;
    temporizadorAviso = setTimeout(ocultarAviso, 7000);
  }
  function confirmarInline(texto, etiquetaSi) {
    if (resolverAviso) resolverAviso(false); // si había otra pregunta abierta, se cancela
    clearTimeout(temporizadorAviso);
    return new Promise((resolve) => {
      resolverAviso = resolve;
      const box = $("pagos-aviso");
      box.className = "aviso-barra aviso-confirmar";
      box.innerHTML = `<span>${esc(texto)}</span><button type="button" id="aviso-si">${esc(etiquetaSi)}</button><button type="button" id="aviso-no" class="secundario">Cancelar</button>`;
      const cerrar = (v) => {
        resolverAviso = null;
        ocultarAviso();
        resolve(v);
      };
      $("aviso-si").addEventListener("click", () => cerrar(true));
      $("aviso-no").addEventListener("click", () => cerrar(false));
      $("aviso-si").focus();
    });
  }

  // Casilla de arriba: marcar o desmarcar como pagados todos los envíos que se ven en la tabla
  $("sel-todos-pagos").addEventListener("change", async (e) => {
    const marcar = e.target.checked;
    const afectados = pagosVisibles.filter((p) => !!p.pagado !== marcar);
    if (!afectados.length) {
      avisoPagos(marcar ? "Todos los que se ven ya están marcados como pagados." : "Ninguno de los que se ven está marcado como pagado.", "");
      return pintarPagos();
    }
    const ok = await confirmarInline(
      `¿${marcar ? "Marcar como PAGADOS" : "Quitar la marca de pagado a"} los ${afectados.length} envíos que se ven en la tabla?`,
      marcar ? "Sí, marcar como pagados" : "Sí, quitar la marca"
    );
    if (!ok) return pintarPagos();
    e.target.disabled = true;
    try {
      const r = await api("/api/pagos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: afectados.map((p) => p.id), pagado: marcar }),
      });
      let n = 0;
      afectados.forEach((p) => {
        const d = r.actualizados && r.actualizados[p.id];
        if (!d) return;
        n++;
        if (d.pagado) {
          p.pagado = true;
          p.fechaPago = d.fechaPago;
        } else {
          delete p.pagado;
          delete p.fechaPago;
        }
      });
      avisoPagos(`✅ ${n} envío${n === 1 ? "" : "s"} ${marcar ? "marcado" + (n === 1 ? "" : "s") + " como pagado" + (n === 1 ? "" : "s") : "sin marca de pagado"}.`, "ok");
    } catch (err) {
      avisoPagos("⚠ No se pudo guardar: " + err.message, "error");
      await cargarPagos();
    } finally {
      e.target.disabled = false;
      pintarPagos();
    }
  });
  $("buscar-pagos").addEventListener("input", pintarPagos);
  $("filtro-metodo").addEventListener("change", pintarPagos);
  $("orden-pagos").addEventListener("change", pintarPagos);
  $("xlsx-pagos").addEventListener("click", () => {
    try {
      descargarPagosXlsx();
    } catch (err) {
      alert("No se pudo generar el Excel: " + err.message);
    }
  });
  $("copiar-enlace").addEventListener("click", async () => {
    const url = location.origin + "/pago.html";
    try {
      await navigator.clipboard.writeText(url);
      alert("Enlace copiado:\n" + url);
    } catch {
      prompt("Copiá este enlace:", url);
    }
  });
  $("cuerpo-pagos").addEventListener("click", async (e) => {
    const id = e.target.dataset && e.target.dataset.delPago;
    if (!id) return;
    if (!confirm("¿Eliminar este dato de pago? Esta acción no se puede deshacer.")) return;
    try {
      await api("/api/pagos?id=" + encodeURIComponent(id), { method: "DELETE" });
      await cargarPagos();
    } catch (err) {
      alert(err.message);
    }
  });
  $("buscar").addEventListener("input", pintar);
  $("filtro-pago").addEventListener("change", pintar);
  $("buscar-puestos").addEventListener("input", pintar);
  $("filtro-puesto").addEventListener("change", pintar);
  $("guardar-puestos").addEventListener("click", async () => {
    const puestos = parseInt($("num-puestos").value, 10);
    const tamano = parseInt($("tamano").value, 10);
    if (!puestos || puestos < 1) return alert("Escribí la cantidad de puestos.");
    if (!tamano || tamano < 1) return alert("Escribí cuántas personas van por puesto.");
    try {
      await api("/api/asignar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ puestos, tamano }),
      });
      await cargar();
    } catch (err) {
      alert(err.message);
    }
  });
  // Asignación manual: al cambiar el selector de una fila se guarda en el momento
  $("cuerpo-puestos").addEventListener("change", async (e) => {
    const ced = e.target.dataset && e.target.dataset.puestoDe;
    if (!ced) return;
    const valor = e.target.value;
    e.target.disabled = true;
    try {
      const r = await api("/api/asignar", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cedula: ced, puesto: valor === "" ? null : Number(valor) }),
      });
      asignacion = r.asignacion;
      pintar();
    } catch (err) {
      alert(err.message);
      await cargar();
    }
  });
  $("crear-grupos").addEventListener("click", async () => {
    const tamano = parseInt($("tamano").value, 10);
    if (!tamano || tamano < 1) return alert("Escribí cuántas personas van por puesto.");
    const puestos = Math.ceil(datos.length / tamano);
    const aviso = asignacion && Object.keys(asignacion.mapa || {}).length ? "\n\nEsto REEMPLAZA toda la asignación actual, incluida la que hiciste a mano." : "";
    if (!confirm(`Se repartirán ${datos.length} inscritos en ${puestos} puesto(s) de hasta ${tamano} personas.${aviso}\n\n¿Continuar?`)) return;
    try {
      await api("/api/asignar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tamano, modo: $("modo").value }),
      });
      await cargar();
    } catch (err) {
      alert(err.message);
    }
  });
  $("borrar-grupos").addEventListener("click", async () => {
    if (!asignacion) return alert("No hay asignación que borrar.");
    if (!confirm("¿Borrar TODA la asignación (puestos y personas asignadas)? Las personas ya no verán su puesto en la consulta.")) return;
    try {
      await api("/api/asignar", { method: "DELETE" });
      await cargar();
    } catch (err) {
      alert(err.message);
    }
  });
  $("xlsx").addEventListener("click", descargarXlsx);
  // Estilos propios de la hoja impresa (incrustados: no dependen de ningún archivo externo)
  const CSS_IMPRESION = `
    *{box-sizing:border-box}
    body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0b3d91;margin:0;padding:16px;background:#fff;line-height:1.35}
    h1{font-size:1.4rem;color:#0b3d91;margin:0 0 14px}
    .cuadros{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
    .cuadro{border:1.5px solid #0b3d91;border-radius:10px;overflow:hidden;break-inside:avoid;page-break-inside:avoid}
    .cuadro-head{display:flex;justify-content:space-between;align-items:center;background:#e3ecfb;color:#0b3d91;border-bottom:1.5px solid #0b3d91;padding:8px 12px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .cuadro.excede .cuadro-head{background:#e3ecfb}
    .cuadro-titulos{display:flex;flex-direction:column;line-height:1.2}
    .cuadro-titulo{font-weight:700;font-size:1.05rem}
    .cuadro-lugar{font-size:.85rem}
    .cuadro-conteo{font-weight:700;font-size:.9rem}
    .cuadro-lista{margin:0;padding:8px 12px 8px 32px}
    .cuadro-lista li{padding:3px 0;border-bottom:1px dashed #7f9bd1;font-size:.92rem}
    .cuadro-lista li:last-child{border-bottom:none}
    .cuadro-talla{float:right;margin-left:10px;min-width:2.6em;text-align:center;font-weight:700;font-size:.82rem;color:#0b3d91;border:1px solid #0b3d91;border-radius:6px;padding:0 6px}
    .cuadro-tallas{border-top:1.5px solid #0b3d91;background:#f3f7fe;padding:7px 12px;font-size:.85rem;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .cuadro-vacio{margin:0;padding:12px;font-style:italic}
    @page{margin:12mm}
  `;

  // Estilos extra para "un puesto por hoja": una columna, letra más grande y salto de página entre puestos
  const CSS_UNA_POR_HOJA = `
    body{padding:0}
    h1{display:none}
    .cuadros{display:block}
    .cuadro{break-after:page;page-break-after:always;margin:0;border-width:2px}
    .cuadro:last-child{break-after:auto;page-break-after:auto}
    .cuadro-head{padding:16px 22px}
    .cuadro-titulo{font-size:2rem}
    .cuadro-lugar{font-size:1.3rem}
    .cuadro-conteo{font-size:1.3rem}
    .cuadro-lista{padding:14px 22px 14px 48px}
    .cuadro-lista li{font-size:1.25rem;padding:7px 0}
    .cuadro-talla{font-size:1.05rem;min-width:3.2em;padding:1px 8px}
    .cuadro-tallas{font-size:1.15rem;padding:12px 22px}
    .cuadro-vacio{font-size:1.2rem;padding:20px}
    @page{margin:14mm}
  `;
  function abrirImpresion(css) {
    const cuadros = $("cuadros").innerHTML;
    const w = window.open("", "_blank");
    if (!w) return alert("El navegador bloqueó la ventana de impresión. Permití las ventanas emergentes e intentá de nuevo.");
    w.document.write(
      `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Puestos de asistencia</title><style>${CSS_IMPRESION}${css}</style></head>` +
        `<body><h1>Puestos de asistencia</h1><div class="cuadros">${cuadros}</div></body></html>`
    );
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 400);
  }
  $("imprimir-cuadros").addEventListener("click", () => abrirImpresion(""));
  $("imprimir-hojas").addEventListener("click", () => abrirImpresion(CSS_UNA_POR_HOJA));
  $("csv").addEventListener("click", descargarCsv);
  $("refrescar").addEventListener("click", () => cargar().catch((e) => alert(e.message)));
  $("salir").addEventListener("click", () => {
    sessionStorage.removeItem("adminClave");
    location.reload();
  });
  $("cuerpo").addEventListener("click", async (e) => {
    const d = e.target.dataset || {};

    if (d.edit) {
      editando = d.edit;
      return pintar();
    }
    if (d.cancelar) {
      editando = null;
      return pintar();
    }
    if (d.guardar) {
      const nuevo = {
        original: d.guardar,
        cedula: $("ed-cedula").value.trim(),
        nombre: $("ed-nombre").value.replace(/\s+/g, " ").trim(),
        telefono: $("ed-telefono").value.trim(),
        talla: $("ed-talla").value,
      };
      if (!/^\d{7,15}$/.test(nuevo.cedula)) return alert("La cédula debe contener solo números.");
      if (nuevo.nombre.length < 5 || !REGEX_NOMBRE.test(nuevo.nombre)) return alert("El nombre debe contener solo letras.");
      if (!/^\+?\d{8,15}$/.test(nuevo.telefono.replace(/[\s-]/g, ""))) return alert("El teléfono debe tener solo números.");
      try {
        await api("/api/participantes", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(nuevo),
        });
        editando = null;
        await cargar();
      } catch (err) {
        alert(err.message);
      }
      return;
    }
    if (d.del) {
      if (!confirm(`¿Eliminar el registro de la cédula ${d.del}? Esta acción no se puede deshacer.`)) return;
      try {
        await api(`/api/participantes?cedula=${encodeURIComponent(d.del)}`, { method: "DELETE" });
        await cargar();
      } catch (err) {
        alert(err.message);
      }
    }
  });


  // ---- Pestañas ----
  function mostrarTab(nombre) {
    ["participantes", "puestos", "cuadros", "pagos"].forEach((t) => {
      $("tab-" + t).classList.toggle("oculto", t !== nombre);
      $("btn-tab-" + t).classList.toggle("activa", t === nombre);
    });
    sessionStorage.setItem("adminTab", nombre);
  }
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => mostrarTab(b.dataset.tab)));
  const tabGuardada = sessionStorage.getItem("adminTab");
  mostrarTab(["puestos", "cuadros", "pagos"].includes(tabGuardada) ? tabGuardada : "participantes");

  if (clave) cargar().catch(() => sessionStorage.removeItem("adminClave"));
})();
