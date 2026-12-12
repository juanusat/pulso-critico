import QRCode from 'qrcode'
import type { EvidenceOut, IncidentDetail } from '../api/types'
import { classifyEvidence } from './evidence'
import { STATUS_LABEL, TREND_LABEL, formatDate, infraLabel, urgencyColor, urgencyWord } from './labels'

const SEMAPHORE_META: Record<string, { label: string; bg: string; fg: string }> = {
  TRANSITABLE: { label: 'VERDE · Inspeccionada / transitable', bg: '#dcfce7', fg: '#166534' },
  RESTRINGIDO: { label: 'AMARILLO · Uso restringido / apuntalamiento', bg: '#fef3c7', fg: '#92400e' },
  CIERRE_TOTAL: { label: 'ROJO · Insegura / cierre total', bg: '#fee2e2', fg: '#991b1b' },
}

const POI_CATEGORY_LABEL: Record<string, string> = {
  HOSPITAL: 'Hospital',
  PUENTE: 'Puente',
  COLEGIO: 'Colegio',
  AGUA_SANEAMIENTO: 'Agua y saneamiento',
  ENERGIA: 'Energía',
  VIA_PRINCIPAL: 'Vía principal',
  REFUGIO: 'Refugio',
}

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '—')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Convierte WGS84 (lat, lng) a UTM (zona 17S/18S/19S en Perú) para fichas técnicas de Defensa Civil. */
export function wgs84ToUtm(lat: number, lng: number): { zone: string; easting: number; northing: number } {
  const a = 6378137.0
  const f = 1 / 298.257223563
  const k0 = 0.9996
  const e2 = f * (2 - f)
  const ep2 = e2 / (1 - e2)

  const zoneNum = Math.floor((lng + 180) / 6) + 1
  const lon0 = ((zoneNum - 1) * 6 - 180 + 3) * (Math.PI / 180)
  const phi = lat * (Math.PI / 180)
  const lam = lng * (Math.PI / 180)

  const sinPhi = Math.sin(phi)
  const cosPhi = Math.cos(phi)
  const tanPhi = Math.tan(phi)

  const N = a / Math.sqrt(1 - e2 * sinPhi * sinPhi)
  const T = tanPhi * tanPhi
  const C = ep2 * cosPhi * cosPhi
  const A = cosPhi * (lam - lon0)

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi))

  const easting =
    k0 *
      N *
      (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) +
    500000.0

  let northing =
    k0 *
    (M +
      N *
        tanPhi *
        (A ** 2 / 2 +
          ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 +
          ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720))
  if (lat < 0) northing += 10000000.0

  return {
    zone: `${zoneNum}${lat >= 0 ? 'N' : 'S'}`,
    easting: Math.round(easting),
    northing: Math.round(northing),
  }
}

function selectReportEvidences(evidences: EvidenceOut[]): EvidenceOut[] {
  const nonDuplicates = evidences.filter((e) => !e.is_duplicate)
  const list = nonDuplicates.length > 0 ? nonDuplicates : evidences
  if (list.length <= 6) return list
  return [...list.slice(0, 3), ...list.slice(-3)]
}

function resolveMediaUrl(mediaUrl: string, origin: string): string {
  if (/^https?:\/\//i.test(mediaUrl)) return mediaUrl
  return `${origin}${mediaUrl.startsWith('/') ? '' : '/'}${mediaUrl}`
}

export function buildEdanHtml(detail: IncidentDetail, qrDataUrl: string, origin: string): string {
  const trackUrl = `${origin}/seguimiento/${encodeURIComponent(detail.tracking_code)}`
  const utm = wgs84ToUtm(detail.lat, detail.lng)
  const sem = detail.semaphore ? SEMAPHORE_META[detail.semaphore] : null
  const urgColor = urgencyColor(detail.current_urgency)
  const urgScore = detail.current_urgency !== null ? `${detail.current_urgency.toFixed(1)} / 5.0` : 'Pendiente'
  const urgLabel = urgencyWord(detail.current_urgency)
  const issuedAt = new Date().toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' })

  const poisRows =
    detail.nearby_pois.length > 0
      ? detail.nearby_pois
          .map(
            (p) =>
              `<tr><td>${escapeHtml(p.name)}</td><td>${escapeHtml(POI_CATEGORY_LABEL[p.category] ?? p.category)}</td><td>${p.distance_m} m</td><td>${p.impact_weight}</td></tr>`,
          )
          .join('')
      : `<tr><td colspan="4" class="muted">Sin servicios críticos registrados dentro de 500 m.</td></tr>`

  const corridor = detail.vital_corridor?.interrupted ? detail.vital_corridor : null
  const corridorBannerHtml = corridor
    ? `<div class="semaphore" style="background:#ffe4e6;color:#9f1239;border-color:#fda4af;">Alerta de corredor vital interrumpido (radio ${(corridor.radius_m / 1000).toFixed(0)} km): ${corridor.affected_count} ${corridor.affected_count === 1 ? 'servicio esencial afectado' : 'servicios esenciales afectados'} (+${corridor.bonus_points.toFixed(0)} pts en prioridad)</div>`
    : ''
  const corridorTableHtml = corridor
    ? `<h2>2b. Servicios esenciales afectados por corredor vital interrumpido (radio ${(corridor.radius_m / 1000).toFixed(0)} km)</h2>
    <table>
      <thead><tr><th>Servicio esencial</th><th>Categoría</th><th>Distancia</th><th>Peso impacto</th></tr></thead>
      <tbody>${corridor.affected_services
        .map(
          (s) =>
            `<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(POI_CATEGORY_LABEL[s.category] ?? s.category)}</td><td>${s.distance_m >= 1000 ? `${(s.distance_m / 1000).toFixed(2)} km` : `${s.distance_m} m`}</td><td>${s.impact_weight}</td></tr>`,
        )
        .join('')}</tbody>
    </table>`
    : ''

  const resourcesList =
    detail.ai_details?.resources && detail.ai_details.resources.length > 0
      ? `<ul>${detail.ai_details.resources.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`
      : `<p class="muted">Sin estimación de recursos registrada.</p>`

  const risksList =
    detail.ai_details?.secondary_risks && detail.ai_details.secondary_risks.length > 0
      ? `<ul>${detail.ai_details.secondary_risks.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`
      : `<p class="muted">Sin riesgos secundarios registrados.</p>`

  const photosHtml = selectReportEvidences(detail.evidences)
    .map((ev, idx) => {
      const kind = classifyEvidence(ev)
      const imgSrc = resolveMediaUrl(ev.media_url, origin)
      const deltaTxt = ev.delta !== null ? ` (${ev.delta >= 0 ? '+' : ''}${ev.delta.toFixed(1)})` : ''
      const scoreTxt = ev.score_assigned !== null ? `Urgencia ${ev.score_assigned.toFixed(1)}${deltaTxt}` : kind.detail
      return `
        <figure class="photo-card">
          <img src="${escapeHtml(imgSrc)}" alt="Evidencia ${idx + 1}" />
          <figcaption>
            <div class="photo-head"><strong>#${idx + 1} · ${escapeHtml(kind.label)}</strong><span>${escapeHtml(formatDate(ev.captured_at))}</span></div>
            <div>${escapeHtml(scoreTxt)}</div>
            ${ev.ai_notes && ev.ai_status === 'COMPLETED' ? `<div class="muted">${escapeHtml(ev.ai_notes)}</div>` : ''}
            ${ev.reporter_note ? `<div class="muted">“${escapeHtml(ev.reporter_note)}”</div>` : ''}
            ${ev.uploaded_by_name ? `<div class="muted">Operador: ${escapeHtml(ev.uploaded_by_name)}</div>` : ''}
          </figcaption>
        </figure>`
    })
    .join('')

  const eventsRows =
    detail.events.length > 0
      ? detail.events
          .map((ev) => {
            const action =
              ev.event_type === 'STATUS_CHANGED'
                ? `Estado: ${STATUS_LABEL[ev.from_status as keyof typeof STATUS_LABEL] ?? ev.from_status ?? '—'} → ${STATUS_LABEL[ev.to_status as keyof typeof STATUS_LABEL] ?? ev.to_status ?? '—'}`
                : ev.event_type === 'CREATED'
                  ? 'Reporte inicial registrado'
                  : ev.event_type === 'OFFICIAL_PHOTO'
                    ? 'Evidencia oficial adjuntada'
                    : ev.event_type === 'AI_INITIAL'
                      ? 'Evaluación inicial por IA'
                      : 'Reevaluación evolutiva por IA'
            const actor = ev.actor_name ? `${ev.actor_name}${ev.actor_entity ? ` (${ev.actor_entity})` : ''}` : 'Sistema'
            return `<tr><td>${escapeHtml(formatDate(ev.created_at))}</td><td>${escapeHtml(action)}</td><td>${escapeHtml(actor)}</td><td>${escapeHtml(ev.notes)}</td></tr>`
          })
          .join('')
      : `<tr><td colspan="4" class="muted">Sin eventos de auditoría registrados.</td></tr>`

  return `<!doctype html>
<html lang="es-PE">
<head>
  <meta charset="UTF-8" />
  <title>Ficha EDAN — ${escapeHtml(detail.tracking_code)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; font-family: "Inter", "Segoe UI", Arial, sans-serif; color: #0f172a; font-size: 11px; line-height: 1.42; background: #fff; }
    .toolbar { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 14px; background: #f1f5f9; border-bottom: 1px solid #cbd5e1; }
    .toolbar button { border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 700; font-size: 12px; cursor: pointer; }
    .btn-print { background: #0d9488; color: #fff; }
    .btn-close { background: #e2e8f0; color: #0f172a; }
    .sheet { max-width: 820px; margin: 0 auto; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 14px; border-bottom: 2.5px solid #0d9488; padding-bottom: 10px; margin-bottom: 12px; }
    .kicker { font-size: 9px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #0f766e; }
    h1 { margin: 2px 0 4px; font-size: 16px; font-weight: 800; color: #0f172a; }
    .meta-line { font-size: 10.5px; color: #334155; }
    .qr-box { text-align: center; flex-shrink: 0; }
    .qr-box img { width: 82px; height: 82px; display: block; margin: 0 auto; }
    .qr-box span { font-size: 8px; color: #64748b; }
    .semaphore { border-radius: 8px; padding: 8px 12px; font-weight: 800; font-size: 11.5px; margin-bottom: 10px; border: 1px solid rgba(15,23,42,.1); }
    .grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-bottom: 10px; }
    .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 9px; background: #f8fafc; break-inside: avoid; }
    .card label { display: block; font-size: 8.5px; font-weight: 700; text-transform: uppercase; color: #64748b; margin-bottom: 2px; }
    .card .val { font-size: 12.5px; font-weight: 800; color: #0f172a; }
    h2 { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #0f766e; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; margin: 13px 0 7px; }
    ul { margin: 3px 0 0; padding-left: 16px; }
    li { margin: 2px 0; }
    p { margin: 3px 0; }
    .muted { color: #64748b; font-size: 10px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; font-size: 10px; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; color: #334155; }
    .photos { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
    .photo-card { margin: 0; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; break-inside: avoid; background: #fff; }
    .photo-card img { width: 100%; height: 150px; object-fit: cover; display: block; background: #e2e8f0; }
    .photo-card figcaption { padding: 6px 8px; font-size: 9.5px; background: #f8fafc; }
    .photo-head { display: flex; justify-content: space-between; gap: 6px; margin-bottom: 2px; }
    .signatures { display: grid; grid-template-columns: repeat(2, 1fr); gap: 24px; margin-top: 22px; break-inside: avoid; }
    .sig { border-top: 1px solid #64748b; padding-top: 4px; text-align: center; font-size: 9.5px; color: #475569; }
    .footer { margin-top: 14px; border-top: 1px solid #e2e8f0; padding-top: 6px; font-size: 8.5px; color: #64748b; }
    @media print {
      .toolbar { display: none; }
      .sheet { padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" class="btn-print" onclick="window.print()">Imprimir / guardar PDF</button>
    <button type="button" class="btn-close" onclick="window.close()">Cerrar</button>
  </div>
  <main class="sheet">
    <header class="header">
      <div>
        <div class="kicker">Pulso Crítico · Ficha técnica EDAN / acta de inspección preliminar</div>
        <h1>Evaluación estructural rápida (referencia ATC-20 / INDECI)</h1>
        <div class="meta-line">
          <strong>Código:</strong> ${escapeHtml(detail.tracking_code)} &nbsp;|&nbsp;
          <strong>Estado:</strong> ${escapeHtml(STATUS_LABEL[detail.status] ?? detail.status)} &nbsp;|&nbsp;
          <strong>Emitido:</strong> ${escapeHtml(issuedAt)}
        </div>
      </div>
      <div class="qr-box">
        <img src="${qrDataUrl}" alt="Código QR de seguimiento" />
        <span>Seguimiento público</span>
      </div>
    </header>

    ${sem ? `<div class="semaphore" style="background:${sem.bg};color:${sem.fg};">Semáforo operativo: ${escapeHtml(sem.label)}</div>` : ''}
    ${corridorBannerHtml}

    <div class="grid-4">
      <div class="card"><label>Tipo de infraestructura</label><div class="val">${escapeHtml(infraLabel(detail.infrastructure_type))}</div></div>
      <div class="card"><label>Urgencia (${escapeHtml(urgLabel)})</label><div class="val" style="color:${urgColor};">${escapeHtml(urgScore)}</div></div>
      <div class="card"><label>Prioridad y tendencia</label><div class="val">${detail.priority_index.toFixed(1)} · ${escapeHtml(TREND_LABEL[detail.trend] ?? detail.trend)}</div></div>
      <div class="card"><label>Confirmaciones / capturas</label><div class="val">${detail.confirmations_count} rep. · ${detail.evidences.length} fotos</div></div>
    </div>

    <div class="card" style="margin-bottom:10px;">
      <label>Ubicación georreferenciada e identificación territorial</label>
      <p><strong>${escapeHtml(detail.place_label)}</strong></p>
      <p class="meta-line">
        <strong>UBIGEO:</strong> ${escapeHtml(detail.ubigeo_code)}${detail.ubigeo_name ? ` (${escapeHtml(detail.ubigeo_name)})` : ''} &nbsp;|&nbsp;
        <strong>WGS84:</strong> ${detail.lat.toFixed(6)}, ${detail.lng.toFixed(6)} &nbsp;|&nbsp;
        <strong>UTM:</strong> Zona ${escapeHtml(utm.zone)} · ${utm.easting} E · ${utm.northing} N
      </p>
    </div>

    <h2>1. Dictamen técnico y recomendación operativa</h2>
    <div class="card" style="margin-bottom:8px;">
      <p><strong>Diagnóstico técnico:</strong> ${escapeHtml(detail.ai_summary ?? 'Evaluación en curso.')}</p>
      <p><strong>Acción recomendada:</strong> ${escapeHtml(detail.recommended_action ?? 'Inspección en campo por cuadrilla técnica.')}</p>
      ${detail.ai_details?.model ? `<p class="muted">Modelo de apoyo: ${escapeHtml(detail.ai_details.model)}${detail.ai_details.confidence !== undefined ? ` · confianza ${Math.round(detail.ai_details.confidence * 100)}%` : ''}</p>` : ''}
    </div>
    <div class="grid-2">
      <div class="card"><label>Materiales y recursos estimados</label>${resourcesList}</div>
      <div class="card"><label>Riesgos secundarios identificados</label>${risksList}</div>
    </div>

    <h2>2. Servicios críticos cercanos (radio 500 m)</h2>
    <table>
      <thead><tr><th>Servicio esencial</th><th>Categoría</th><th>Distancia</th><th>Peso impacto</th></tr></thead>
      <tbody>${poisRows}</tbody>
    </table>
    ${corridorTableHtml}

    <h2>3. Evolución fotográfica y evidencias (${detail.evidences.length} capturas totales)</h2>
    <div class="photos">${photosHtml || '<p class="muted">Sin evidencias fotográficas.</p>'}</div>

    <h2>4. Trazabilidad y auditoría del incidente</h2>
    <table>
      <thead><tr><th>Fecha / hora</th><th>Evento</th><th>Responsable</th><th>Observaciones</th></tr></thead>
      <tbody>${eventsRows}</tbody>
    </table>

    <div class="signatures">
      <div class="sig">Inspector técnico / Defensa Civil</div>
      <div class="sig">Responsable COER / Municipalidad</div>
    </div>

    <footer class="footer">
      Ficha generada a demanda por Pulso Crítico (prototipo demostrativo; no sustituye sistemas certificados de Defensa Civil). Enlace de seguimiento: ${escapeHtml(trackUrl)}
    </footer>
  </main>
  <script>
    window.addEventListener('load', function () {
      var imgs = Array.prototype.slice.call(document.images);
      var done = Promise.all(imgs.map(function (img) {
        if (img.complete) return Promise.resolve();
        return new Promise(function (resolve) { img.onload = resolve; img.onerror = resolve; });
      }));
      Promise.race([done, new Promise(function (resolve) { setTimeout(resolve, 2500); })])
        .then(function () { window.print(); });
    });
  </script>
</body>
</html>`
}

/** Genera la ficha EDAN a demanda en una ventana imprimible/PDF (sin guardar archivos en S3). */
export async function openEdanReport(detail: IncidentDetail): Promise<boolean> {
  const origin = window.location.origin
  const trackUrl = `${origin}/seguimiento/${encodeURIComponent(detail.tracking_code)}`
  const qrDataUrl = await QRCode.toDataURL(trackUrl, { width: 164, margin: 1 })
  const html = buildEdanHtml(detail, qrDataUrl, origin)

  const popup = window.open('', '_blank', 'width=940,height=760')
  if (!popup) return false
  popup.document.open()
  popup.document.write(html)
  popup.document.close()
  return true
}
