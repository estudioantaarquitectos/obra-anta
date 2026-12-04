import { isAiEnabled, renderAiButtonHtml, openAiAssistantModal } from '../utils/aiAssistant.js';
/* ==========================================================================
   ANTA OBRA - Acta Editor View
   Follows institutional guidelines with:
   - Dynamic Apartados (1_APARTADO) and Secciones (1.1_Sección/tema)
   - Rich text editor per section (Bold, Italic, Underline, Lists, Colors)
   - Smart paste from Word / Excel (cleans proprietary markup, preserves tables)
   - Image paste support with automatic client-side compression
   - Photo annex with date and description
   - Direct DOCX and PDF export using official Word template
   ========================================================================== */

import { db, normalizeActa, normalizeReunion, isDefaultSignerRole } from '../db.js';
import { auth } from '../auth.js';
import { modal, showToast } from '../modal.js';
import { renderAgentAvatarHtml } from '../utils/avatar.js';

export function renderActaEditor(container, router, params = {}) {
  const isReunion = Boolean(params && (params.isReunion || params.tipoDocumento === 'reunion'));
  let isEditing = Boolean(params && params.id);
  const settings = db.getSettings();
  const obraId = (params && params.obraId) || db.getActiveObraId();
  const currentObra = db.getObraById(obraId) || db.getActiveObra();

  if (currentObra && !auth.canAccessObra(currentObra)) {
    showToast('Non ten permisos para acceder a este expediente', 'warning');
    router.navigate('dashboard');
    return;
  }

  let actaData;
  if (isEditing) {
    const existing = isReunion
      ? (db.getReunionById(params.id) || db.getActaById(params.id))
      : db.getActaById(params.id);
    if (!existing) {
      showToast(isReunion ? 'A reunión solicitada non existe' : 'El acta solicitada no existe', 'error');
      router.navigate('expediente', { id: obraId, tab: isReunion ? 'reuniones' : 'actas' });
      return;
    }
    actaData = isReunion
      ? normalizeReunion(JSON.parse(JSON.stringify(existing)))
      : normalizeActa(JSON.parse(JSON.stringify(existing)));
    if (!actaData.obraId && currentObra) {
      actaData.obraId = currentObra.id;
    }
    actaData.anexosPdf = actaData.anexosPdf || [];
    actaData.fotos = Array.isArray(actaData.fotos) ? actaData.fotos : [];

    // Ensure all asistentes have asistio, firma, cargo ("Cargo / Titulación Habitual") and entidad ("Entidade, Empresa ou Organismo") from agent ficha
    const allDbAgentesForSync = db.getAgentes() || [];
    const obraAgentesForSync = Array.isArray(currentObra?.agentes) ? currentObra.agentes : [];
    const roleCodesSet = new Set(['do', 'dem', 'de', 'css', 'jo', 'propiedade', 'controlcalidade', 'municipal', 'arqueoloxía', 'arqueologia', 'especialista', 'outro']);

    const findMatchingAgente = (asist) => {
      if (!asist) return null;
      const agId = asist.agenteId || asist.id;
      let match = allDbAgentesForSync.find(a => String(a.id) === String(agId));
      if (!match && asist.nombre) {
        const normName = asist.nombre.trim().toLowerCase();
        match = allDbAgentesForSync.find(a => {
          const dbName = (a.nombre || '').trim().toLowerCase();
          return dbName === normName || dbName.includes(normName) || normName.includes(dbName);
        });
      }
      if (!match && asist.nombre) {
        const normName = asist.nombre.trim().toLowerCase();
        const oaMatch = obraAgentesForSync.find(oa => {
          const oaName = (oa.nombre || '').trim().toLowerCase();
          return oaName === normName || oaName.includes(normName) || normName.includes(oaName);
        });
        if (oaMatch) {
          if (oaMatch.agenteId) {
            match = allDbAgentesForSync.find(a => String(a.id) === String(oaMatch.agenteId));
          }
          if (!match) {
            match = oaMatch;
          }
        }
      }
      return match || null;
    };

    (actaData.asistentes || []).forEach(asist => {
      asist.asistio = true;
      const dbMatch = findMatchingAgente(asist);
      if (dbMatch) {
        asist.agenteId = dbMatch.id || dbMatch.agenteId || asist.agenteId;
        const curCargo = (asist.cargo || '').trim();
        const targetCargo = dbMatch.cargoHabitual || dbMatch.cargo_habitual || dbMatch.cargo;
        if (targetCargo && (!curCargo || roleCodesSet.has(curCargo.toLowerCase()) || curCargo.toLowerCase() === 'agente de obra')) {
          asist.cargo = targetCargo;
        }
        const curEntidad = (asist.entidad || '').trim();
        const targetEntidad = dbMatch.entidad || dbMatch.empresa;
        if (targetEntidad && (!curEntidad || curEntidad === 'Dirección Facultativa' || roleCodesSet.has(curCargo.toLowerCase()))) {
          asist.entidad = targetEntidad;
        }
      }
      if (asist.firma === undefined) {
        if (actaData.firmas && actaData.firmas.length > 0) {
          asist.firma = actaData.firmas.some(f => 
            (f.asistenteId && f.asistenteId === asist.id) ||
            (f.nombre && asist.nombre && f.nombre.toLowerCase().includes(asist.nombre.toLowerCase())) ||
            (f.texto && asist.nombre && f.texto.toLowerCase().includes(asist.nombre.toLowerCase()))
          );
        } else {
          asist.firma = isDefaultSignerRole(asist.cargo, asist.entidad);
        }
      }
    });

    // Derive active firmas from attendees who sign
    actaData.firmas = (actaData.asistentes || [])
      .filter(a => a.firma)
      .map(a => ({
        asistenteId: a.id,
        nombre: a.nombre,
        cargo: a.cargo || 'Dirección Facultativa',
        texto: `Fdo. ${a.nombre || ''} (${a.cargo || ''})`
      }));
  } else {
    // Nuevo Documento en blanco: solo se rellenan los datos de identificación con número correlativo y fecha actual
    const nextNum = isReunion ? db.getNextReunionNumber(currentObra?.id) : db.getNextActaNumber(currentObra?.id);
    const now = new Date();
    const todayIso = now.toISOString().split('T')[0];
    const currentHora = now.toTimeString().slice(0, 5);

    if (isReunion) {
      actaData = normalizeReunion({
        id: `reu-${Date.now()}`,
        obraId: currentObra ? currentObra.id : 'obra-castillo-san-felipe',
        tipoDocumento: 'reunion',
        numero: nextNum,
        fecha: todayIso,
        hora: currentHora,
        tipoModalidad: 'Presencial',
        lugar: '',
        obra: currentObra ? currentObra.titulo : settings.obraPrincipal,
        obraTitulo: currentObra ? currentObra.titulo : settings.obraPrincipal,
        situacion: currentObra ? currentObra.situacion : settings.situacion,
        expediente: currentObra ? currentObra.expediente : settings.expediente,
        asistentes: [],
        apartados: [],
        firmas: [],
        fotos: [],
        anexosPdf: [],
        estado: 'borrador'
      });
    } else {
      actaData = normalizeActa({
        id: `acta-${Date.now()}`,
        obraId: currentObra ? currentObra.id : 'obra-castillo-san-felipe',
        numero: nextNum,
        fecha: todayIso,
        obra: currentObra ? currentObra.titulo : settings.obraPrincipal,
        obraTitulo: currentObra ? currentObra.titulo : settings.obraPrincipal,
        situacion: currentObra ? currentObra.situacion : settings.situacion,
        expediente: currentObra ? currentObra.expediente : settings.expediente,
        asistentes: [],
        apartados: [],
        firmas: [],
        fotos: [],
        anexosPdf: [],
        estado: 'borrador'
      });
    }
  }

  function render() {
    const rawDO = currentObra?.direccionObra || 'Rosa Vilas Romalde y Sergio Beceiro Lodeiro (DO)';
    const doClean = rawDO.includes(' / ') ? rawDO.split(' / ')[0].trim() : rawDO;
    const deClean = currentObra?.direccionEjecucion || (rawDO.includes(' / ') ? rawDO.split(' / ')[1].trim() : '—');
    const coordinadorCSSStr = currentObra?.coordinadorCSS || '—';

    container.innerHTML = `
      <div class="content-wrapper">
        <div class="editor-container">

          <!-- Sticky Top Action Bar -->
          <div class="editor-sticky-header">
            <div class="editor-meta-info">
              <span class="editor-type-badge">${isReunion ? 'Reunión semanal' : 'Visita de Obra'}</span>
              <div class="editor-doc-title">
                ${isReunion ? 'Reunión semanal' : 'Visita de Obra'} nº ${actaData.numero} • ${actaData.fecha ? formatDate(actaData.fecha) : 'Sin fecha'}
              </div>
            </div>

            <div class="editor-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="btn-cancel">
                Cancelar
              </button>
              ${isEditing ? `
                <button type="button" class="btn btn-secondary btn-sm" id="btn-export-docx-editor" title="Exportar documento a Word (.docx) con plantilla oficial">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
                  <span>DOCX</span>
                </button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-export-pdf-editor" title="Generar y descargar PDF Oficial desde Word (.pdf)">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
                  <span>PDF Oficial</span>
                </button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-preview">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                  Ver Oficial
                </button>
              ` : ''}
              ${isAiEnabled() ? renderAiButtonHtml("Asistente IA (Voz / Doc)", "btn-ai-acta-top") : ""}
              <button type="button" class="btn btn-secondary btn-sm" id="btn-save-acta" style="border-color: var(--primary); color: var(--primary); font-weight: 600;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
                Guardar
              </button>
              <button type="button" class="btn btn-primary" id="btn-save-back-acta">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
                Guardar y volver
              </button>
            </div>
          </div>

          <form id="acta-form">

            ${isReunion ? `
              <!-- Section 1: Datos Xerais da Obra (Informativos) -->
              <div class="editor-section">
                <div class="editor-section-header">
                  <div>
                    <div class="editor-section-title">
                      <span class="section-number-tag">1</span>
                      Datos Xerais da Obra
                    </div>
                    <div class="editor-section-desc">Información institucional vinculada ao expediente de obra</div>
                  </div>
                </div>
                <div class="editor-section-body">
                  <div style="background: var(--bg-subtle); border: 1px solid var(--border-light); border-radius: var(--radius-sm); padding: 1rem 1.25rem;">
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 0.85rem; font-size: 0.85rem;">
                      <div><strong style="color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; display: block;">Proxecto:</strong> <span style="font-weight: 700; color: var(--text-main);">${escapeHtml(currentObra?.titulo || actaData.obraTitulo || actaData.obra)}</span></div>
                      <div><strong style="color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; display: block;">Emprazamento:</strong> <span style="color: var(--text-main);">${escapeHtml(currentObra?.situacion || actaData.situacion || '—')}</span></div>
                      <div><strong style="color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; display: block;">Expediente nº:</strong> <span style="font-weight: 700; color: var(--primary);">${escapeHtml(currentObra?.expediente || actaData.expediente || '—')}</span></div>
                      <div><strong style="color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; display: block;">Contratista:</strong> <span style="font-weight: 600; color: var(--text-main);">${escapeHtml(currentObra?.contratista || '—')}</span></div>
                      <div><strong style="color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; display: block;">Dirección de obra:</strong> <span style="color: #1e3a8a; font-weight: 600;">${escapeHtml(doClean)}</span></div>
                      <div><strong style="color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; display: block;">Dirección de execución:</strong> <span style="color: #0284c7; font-weight: 600;">${escapeHtml(deClean)}</span></div>
                      <div><strong style="color: var(--text-muted); font-size: 0.75rem; text-transform: uppercase; display: block;">Coordinador CSS:</strong> <span style="color: var(--text-main);">${escapeHtml(coordinadorCSSStr)}</span></div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Section 2: Datos Xerais da Reunión -->
              <div class="editor-section">
                <div class="editor-section-header">
                  <div>
                    <div class="editor-section-title">
                      <span class="section-number-tag">2</span>
                      Datos Xerais da Reunión semanal
                    </div>
                    <div class="editor-section-desc">Identificación da convocatoria, data, hora e modalidade</div>
                  </div>
                </div>
                <div class="editor-section-body">
                  <div class="form-grid-3">
                    <div class="form-group">
                      <label class="form-label required">Nº de Reunión semanal</label>
                      <input type="number" id="input-numero" class="form-control" value="${actaData.numero}" required min="1" />
                    </div>
                    <div class="form-group">
                      <label class="form-label required">Data da Reunión semanal</label>
                      <input type="date" id="input-fecha" class="form-control" value="${actaData.fecha}" required />
                    </div>
                    <div class="form-group">
                      <label class="form-label required">Hora</label>
                      <input type="text" id="input-hora" class="form-control" value="${escapeHtml(actaData.hora || '10:00')}" placeholder="Ex: 10:00 ou 11:30" required />
                    </div>
                  </div>

                  <div class="form-grid-3" style="margin-top: 0.75rem;">
                    <div class="form-group">
                      <label class="form-label required">Tipo de Reunión semanal</label>
                      <select id="input-tipo-reunion" class="form-control form-select">
                        <option value="Presencial" ${(actaData.tipoModalidad || 'Presencial') === 'Presencial' ? 'selected' : ''}>Presencial</option>
                        <option value="Virtual" ${actaData.tipoModalidad === 'Virtual' ? 'selected' : ''}>Virtual (Videoconferencia)</option>
                        <option value="Híbrida" ${actaData.tipoModalidad === 'Híbrida' ? 'selected' : ''}>Híbrida (Presencial e Virtual)</option>
                      </select>
                    </div>
                    <div class="form-group">
                      <label class="form-label required">Lugar / Canle</label>
                      <input type="text" id="input-lugar" class="form-control" value="${escapeHtml(actaData.lugar || (currentObra?.situacion || 'Caseta de obra'))}" placeholder="Ex: Caseta de obra / Microsoft Teams" required />
                    </div>
                    <div class="form-group">
                      <label class="form-label">Estado do Documento</label>
                      <select id="input-estado" class="form-control form-select">
                        <option value="borrador" ${actaData.estado === 'borrador' ? 'selected' : ''}>Borrador en elaboración</option>
                        <option value="firmada" ${actaData.estado === 'firmada' ? 'selected' : ''}>Firmada e distribuída</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            ` : `
              <!-- Section 0: Encabezado y Datos Generales -->
              <div class="editor-section">
                <div class="editor-section-header">
                  <div>
                    <div class="editor-section-title">
                      <span class="section-number-tag">0</span>
                      Datos de Identificación da Visita de Obra
                    </div>
                    <div class="editor-section-desc">Identificación de la sesión de obra</div>
                  </div>
                </div>
                <div class="editor-section-body">
                  <div class="form-grid-3">
                    <div class="form-group">
                      <label class="form-label required">Nº de Visita de Obra</label>
                      <input type="number" id="input-numero" class="form-control" value="${actaData.numero}" required min="1" />
                    </div>
                    <div class="form-group">
                      <label class="form-label required">Data da Visita de Obra</label>
                      <input type="date" id="input-fecha" class="form-control" value="${actaData.fecha}" required />
                    </div>
                    <div class="form-group">
                      <label class="form-label">Estado del Documento</label>
                      <select id="input-estado" class="form-control form-select">
                        <option value="borrador" ${actaData.estado === 'borrador' ? 'selected' : ''}>Borrador en elaboración</option>
                        <option value="firmada" ${actaData.estado === 'firmada' ? 'selected' : ''}>Firmada y distribuida</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            `}

            <!-- Section 3: Asistentes a la Reunión -->
            <div class="editor-section">
              <div class="editor-section-header">
                <div>
                  <div class="editor-section-title">
                    <span class="section-number-tag">${isReunion ? '3' : 'A'}</span>
                    ${isReunion ? 'Asistentes á Reunión' : 'Asistentes a la Visita / Reunión de Obra'}
                  </div>
                  <div class="editor-section-desc">${isReunion ? 'Persoas convocadas e asistentes á reunión' : 'Personas y cargos presentes en la reunión'}</div>
                </div>
                <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                  <button type="button" class="btn btn-primary btn-sm" id="btn-add-agente" title="Seleccionar dos axentes asignados ao proxecto">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
                    + Engadir axente
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" id="btn-add-asistente" title="Engadir asistente externo ou puntual">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                    + Engadir asistente
                  </button>
                </div>
              </div>
              <div class="editor-section-body">
                <div class="repeater-list" id="asistentes-list">
                  ${(!actaData.asistentes || actaData.asistentes.length === 0) ? `
                    <div style="padding: 1.5rem; text-align: center; background: var(--bg-subtle, #f8fafc); border: 1.5px dashed var(--border-color, #cbd5e1); border-radius: 8px; color: var(--text-muted, #64748b); font-size: 0.9rem;">
                      <div style="font-weight: 600; color: var(--text-main); margin-bottom: 0.25rem;">Non hai asistentes engadidos neste documento.</div>
                      <div style="font-size: 0.82rem;">Pulse <strong>+ Engadir axente</strong> para elixir axentes da obra ou <strong>+ Engadir asistente</strong> para engadir un asistente puntual.</div>
                    </div>
                  ` : (actaData.asistentes || []).map((asist, idx) => {
                    const isSigner = Boolean(asist.firma);
                    return `
                    <div class="repeater-item" data-index="${idx}" data-id="${asist.id || `asist-${idx + 1}`}" data-agente-id="${escapeHtml(asist.agenteId || '')}">
                      <div class="repeater-fields">
                        <div style="flex: 2; min-width: 180px;">
                          <input type="text" class="form-control asist-nombre" placeholder="Nome e Apelidos do Profesional" value="${escapeHtml(asist.nombre)}" />
                        </div>
                        <div style="flex: 2; min-width: 170px;">
                          <input type="text" class="form-control asist-cargo" placeholder="Cargo / Titulación Habitual" value="${escapeHtml(asist.cargo)}" />
                        </div>
                        <div style="flex: 1.5; min-width: 130px;">
                          <input type="text" class="form-control asist-entidad" placeholder="Entidade, Empresa ou Organismo" value="${escapeHtml(asist.entidad || '')}" />
                        </div>
                        <div style="display: flex; align-items: center; gap: 0.4rem; padding: 0 0.5rem; flex-wrap: nowrap; white-space: nowrap;">
                          <label class="label-asist-firma" style="display: flex; align-items: center; gap: 0.4rem; font-size: 0.85rem; cursor: pointer; user-select: none; font-weight: 500; color: var(--text-main);" title="Indica si este asistente firma en el acta oficial">
                            <input type="checkbox" class="asist-firma" ${isSigner ? 'checked' : ''} style="cursor: pointer; width: 16px; height: 16px;" />
                            <span>Firma</span>
                          </label>
                        </div>
                      </div>
                      <button type="button" class="repeater-remove-btn remove-asistente" title="Eliminar fila">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                      </button>
                    </div>
                  `;
                  }).join('')}
                </div>
              </div>
            </div>

            <!-- Section 4: Apartados y Secciones con Editor Enriquecido -->
            <div class="editor-section">
              <div class="editor-section-header">
                <div>
                  <div class="editor-section-title">
                    <span class="section-number-tag">${isReunion ? '4' : 'C'}</span>
                    ${isReunion ? 'Cuestións Tratadas na Reunión' : 'Contenido del Acta: Apartados y Secciones'}
                  </div>
                  <div class="editor-section-desc">
                    ${isReunion 
                      ? 'Estrutura oficial de apartados e seccións (4.1, 4.2...), podendo engadir cantos apartados e temas sexan precisos'
                      : 'Estructura jerárquica oficial (1_APARTADO, 1.1_Sección/tema y texto enriquecido con tablas, imágenes y listas)'}
                  </div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-add-apartado-top">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                  Añadir Apartado
                </button>
              </div>
              <div class="editor-section-body">
                <div class="apartados-container" id="apartados-list">
                  ${(actaData.apartados || []).length === 0 ? `
                    <div style="text-align: center; padding: 1.5rem 1rem; background: var(--bg-subtle, #f8fafc); border: 1px dashed var(--border-light); border-radius: 8px; color: var(--text-muted); font-size: 0.88rem; margin-bottom: 1rem;">
                      <div style="font-weight: 600; color: var(--text-main); margin-bottom: 0.25rem;">Non hai apartados nin seccións neste documento.</div>
                      <div>Pulse <strong>+ Añadir Apartado</strong> para engadir un apartado e as súas seccións correspondentes.</div>
                    </div>
                  ` : ''}
                  ${(actaData.apartados || []).map((ap, apIdx) => `
                    <div class="apartado-card" data-apartado-index="${apIdx}" data-id="${ap.id || `ap-${apIdx + 1}`}">
                      
                      <!-- Cabecera de Apartado -->
                      <div class="apartado-card-header">
                        <div class="apartado-header-left">
                          <span class="apartado-badge">${apIdx + 1}_</span>
                          <input 
                            type="text" 
                            class="form-control apartado-titulo-input" 
                            value="${escapeHtml(cleanNumberPrefix(ap.titulo || ''))}" 
                            placeholder="Título del Apartado (ej: CUESTIONES TRATADAS EN REUNIÓN)" 
                            required 
                          />
                        </div>
                        <div class="apartado-header-actions">
                          <button type="button" class="btn btn-secondary btn-sm btn-move-apartado-up" title="Mover apartado arriba" ${apIdx === 0 ? 'disabled' : ''}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>
                            <span>Subir</span>
                          </button>
                          <button type="button" class="btn btn-secondary btn-sm btn-move-apartado-down" title="Mover apartado abajo" ${apIdx === actaData.apartados.length - 1 ? 'disabled' : ''}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>
                            <span>Bajar</span>
                          </button>
                          <button type="button" class="btn btn-secondary btn-sm btn-delete-apartado" title="Eliminar este apartado" style="color: var(--color-danger); border-color: rgba(239, 68, 68, 0.35);">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                            <span>Eliminar</span>
                          </button>
                        </div>
                      </div>

                      <!-- Lista de Secciones del Apartado -->
                      <div class="secciones-container">
                        ${(ap.secciones || []).map((sec, secIdx) => `
                          <div class="seccion-card" data-seccion-index="${secIdx}" data-id="${sec.id || `sec-${apIdx + 1}-${secIdx + 1}`}">
                            <div class="seccion-card-header">
                              <div class="seccion-header-left">
                                <span class="seccion-badge">${apIdx + 1}.${secIdx + 1}_</span>
                                <input 
                                  type="text" 
                                  class="form-control seccion-titulo-input" 
                                  value="${escapeHtml(cleanNumberPrefix(sec.titulo || ''))}" 
                                  placeholder="Título de la sección o tema (ej: Carpinterías, Cubiertas, EPIS...)" 
                                  required 
                                />
                              </div>
                              <div class="seccion-header-actions">
                                <button type="button" class="btn btn-ghost btn-sm btn-move-seccion-up" title="Mover sección arriba" ${secIdx === 0 ? 'disabled' : ''}>
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>
                                </button>
                                <button type="button" class="btn btn-ghost btn-sm btn-move-seccion-down" title="Mover sección abajo" ${secIdx === (ap.secciones || []).length - 1 ? 'disabled' : ''}>
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>
                                </button>
                                <button type="button" class="btn btn-ghost btn-sm btn-delete-seccion" title="Eliminar sección" style="color: var(--color-danger);">
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                                </button>
                              </div>
                            </div>

                            <div class="seccion-card-body">
                              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem;">
                                <label class="form-hint" style="margin: 0; font-weight: 600; color: var(--text-main);">
                                  Escribe el contenido del tema/sección, o pega contenido:
                                </label>
                                <button type="button" class="rich-tab-toggle-btn" title="Mostrar/ocultar barra de formato (Negrita, Listas, Cores)">
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 16.5-3.5z"></path></svg>
                                  <span>Formato</span>
                                  <span class="toggle-arrow">▾</span>
                                </button>
                              </div>

                              <!-- Rich Text Editor Container -->
                              <div class="rich-editor-container">
                                <div class="rich-editor-toolbar" style="display: none;">
                                  <button type="button" class="rich-toolbar-btn btn-fmt-bold" title="Negrita (Ctrl+B)"><b>B</b></button>
                                  <button type="button" class="rich-toolbar-btn btn-fmt-italic" title="Cursiva (Ctrl+I)"><i>I</i></button>
                                  <button type="button" class="rich-toolbar-btn btn-fmt-underline" title="Subrayado (Ctrl+U)"><u>U</u></button>
                                  
                                  <span class="rich-toolbar-sep"></span>

                                  <button type="button" class="rich-toolbar-btn btn-fmt-ul" title="Lista con viñetas">• Viñetas</button>
                                  <button type="button" class="rich-toolbar-btn btn-fmt-ol" title="Lista numerada">1. Número</button>

                                  <span class="rich-toolbar-sep"></span>

                                  <div class="rich-color-palette" title="Color de texto">
                                    <button type="button" class="rich-color-dot btn-color" data-color="#1e3a8a" style="background:#1e3a8a;" title="Azul institucional"></button>
                                    <button type="button" class="rich-color-dot btn-color" data-color="#1e293b" style="background:#1e293b;" title="Negro texto"></button>
                                    <button type="button" class="rich-color-dot btn-color" data-color="#64748b" style="background:#64748b;" title="Gris medio"></button>
                                    <button type="button" class="rich-color-dot btn-color" data-color="#dc2626" style="background:#dc2626;" title="Rojo alerta"></button>
                                    <button type="button" class="rich-color-dot btn-color" data-color="#16a34a" style="background:#16a34a;" title="Verde"></button>
                                  </div>

                                  <span class="rich-toolbar-sep"></span>

                                  <button type="button" class="rich-toolbar-btn btn-fmt-clear" title="Limpiar formato">Tx</button>
                                </div>

                                <div 
                                  class="rich-editor-content form-control" 
                                  contenteditable="true" 
                                  data-placeholder="Escribe el contenido del tema/sección, o pega contenido..."
                                >${formatContentForEditor(sec.texto)}</div>
                              </div>
                            </div>
                          </div>
                        `).join('')}

                        <div class="seccion-add-container">
                          <button type="button" class="btn btn-secondary btn-sm btn-add-seccion">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                            <span>+ Añadir Sección a este Apartado (${apIdx + 1}.${(ap.secciones || []).length + 1}_)</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>

                <div class="apartado-add-footer">
                  <button type="button" class="btn btn-primary btn-add-apartado">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                    <span>+ Añadir Nuevo Apartado (${(actaData.apartados || []).length + 1}_APARTADO)</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Section 4: Reportaje Fotográfico -->
            <div class="editor-section">
              <div class="editor-section-header">
                <div>
                  <div class="editor-section-title">
                    <span class="section-number-tag">📷</span>
                    Reportaje Fotográfico de Obra (Anexo)
                  </div>
                  <div class="editor-section-desc">
                    Incorpore fotografías con fecha y descripción para el anexo oficial
                  </div>
                </div>
              </div>
              <div class="editor-section-body">
                
                <!-- Photo Upload Box -->
                <div class="photo-uploader-box" id="drop-zone">
                  <input type="file" id="photo-file-input" class="photo-upload-input" accept="image/*" multiple />
                  <div class="photo-upload-icon">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
                  </div>
                  <div style="font-weight: 700; font-size: 1rem; color: var(--text-main); margin-bottom: 0.35rem;">
                    Haga clic o arrastre fotos aquí
                  </div>
                  <div style="font-size: 0.85rem; color: var(--text-muted); max-width: 450px; margin: 0 auto;">
                    Compatible con cámara de smartphone y fotos de PC. Se optimizan automáticamente al subirse.
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" style="margin-top: 1rem;" onclick="document.getElementById('photo-file-input').click()">
                    Seleccionar fotos o abrir cámara
                  </button>
                </div>

                <!-- Photos Grid -->
                <div class="photos-grid" id="photos-grid">
                  ${(actaData.fotos || []).map((foto, idx) => `
                    <div class="photo-card" data-index="${idx}">
                      <div class="photo-preview-wrapper">
                        <img src="${foto.url}" alt="Foto de obra" />
                        <div class="photo-overlay-actions">
                          <button type="button" class="photo-overlay-btn view-photo" title="Ver en grande">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                          </button>
                          <button type="button" class="photo-overlay-btn remove-photo" title="Eliminar foto">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                          </button>
                        </div>
                      </div>
                      <div class="photo-meta-body">
                        <div>
                          <label class="form-hint" style="margin-bottom: 2px; display: block;">Fecha de la foto (por defecto, la de la visita):</label>
                          <input type="date" class="form-control photo-date-input" value="${foto.fecha || actaData.fecha}" />
                        </div>
                        <div>
                          <label class="form-hint" style="margin-bottom: 2px; display: block;">Descripción opcional / Pie de foto:</label>
                          <textarea class="form-control photo-desc-input" placeholder="Descripción de la foto...">${escapeHtml(foto.descripcion || '')}</textarea>
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>

              </div>
            </div>

            ${isReunion ? `
              <!-- Section 5: Firmas da Reunión -->
              <div class="editor-section">
                <div class="editor-section-header">
                  <div>
                    <div class="editor-section-title">
                      <span class="section-number-tag">5</span>
                      Dilixencia de Firmas
                    </div>
                    <div class="editor-section-desc">Firmantes que asinarán o documento oficial (marcar na sección 3 "Asistentes")</div>
                  </div>
                </div>
                <div class="editor-section-body">
                  <div style="background: var(--bg-surface); border: 1px solid var(--border-light); border-radius: var(--radius-sm); padding: 1rem 1.25rem;">
                    ${(() => {
                      const signers = (actaData.asistentes || []).filter(a => a.asistio !== false && a.firma);
                      if (!signers.length) {
                        return `<div style="font-size: 0.85rem; color: var(--text-muted); font-style: italic;">Non hai asinantes seleccionados. Marque a opción "Firma" xunto aos asistentes que deban asinar o documento.</div>`;
                      }
                      return `
                        <div style="display: flex; gap: 1rem; flex-wrap: wrap;">
                          ${signers.map(s => `
                            <div style="background: #f8fafc; border: 1px solid var(--border-light); border-radius: 6px; padding: 0.65rem 1rem; min-width: 220px;">
                              <div style="font-weight: 700; font-size: 0.9rem; color: var(--text-main);">${escapeHtml(s.nombre)}</div>
                              <div style="font-size: 0.78rem; color: var(--primary); font-weight: 500;">${escapeHtml(s.cargo || 'Dirección de Obra')}</div>
                              <div style="font-size: 0.72rem; color: var(--text-muted);">${escapeHtml(s.entidad || '')}</div>
                            </div>
                          `).join('')}
                        </div>
                      `;
                    })()}
                  </div>
                </div>
              </div>
            ` : ''}

            <!-- Section 6: Anexos Documentales PDF -->
            <div class="editor-section">
              <div class="editor-section-header">
                <div>
                  <div class="editor-section-title">
                    <span class="section-number-tag">${isReunion ? '6' : '📎'}</span>
                    ${isReunion ? 'Anexos Documentais PDF e Separata Oficial' : 'Anexos Documentales PDF'}
                  </div>
                  <div class="editor-section-desc">
                    Adjunte documentos PDF (ensayos, planos, informes) que se incorporarán automáticamente al PDF final con separata oficial A4.
                  </div>
                </div>
              </div>
              <div class="editor-section-body">
                <!-- Informative Callout -->
                <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: var(--radius-sm); padding: 0.65rem 0.9rem; margin-bottom: 1rem; font-size: 0.82rem; color: #1e40af; display: flex; align-items: center; gap: 0.6rem;">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink: 0;"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                  <span>Los archivos PDF subidos en este apartado se concatenarán de forma correlativa al PDF oficial emitido con su separata institucional.</span>
                </div>

                <!-- PDF Upload Dropzone -->
                <div class="photo-uploader-box" id="pdf-drop-zone" style="border-style: dashed; padding: 1.5rem 1rem;">
                  <input type="file" id="pdf-file-input" class="photo-upload-input" accept="application/pdf" multiple />
                  <div class="photo-upload-icon" style="color: #dc2626;">
                    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                  </div>
                  <div style="font-weight: 700; font-size: 0.95rem; color: var(--text-main); margin-bottom: 0.25rem;">
                    Arrastre archivos PDF aquí o pulse para seleccionar
                  </div>
                  <div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 0.75rem;">
                    Compatible con informes de ensayos, fichas técnicas, actas de replanteo, planos o documentos escaneados.
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" onclick="document.getElementById('pdf-file-input').click()">
                    Seleccionar archivos PDF
                  </button>
                </div>

                <!-- PDF Annexes List -->
                <div id="pdf-annexes-list" style="margin-top: 1rem; display: flex; flex-direction: column; gap: 0.5rem;">
                  ${(actaData.anexosPdf && actaData.anexosPdf.length > 0) ? actaData.anexosPdf.map((pdf, pIdx) => `
                    <div class="pdf-annex-item" data-index="${pIdx}" style="background: var(--bg-surface); border: 1px solid var(--border-light); border-radius: var(--radius-sm); padding: 0.85rem 1rem; margin-bottom: 0.6rem;">
                      <div style="display: flex; gap: 0.85rem; align-items: flex-start;">
                        <div style="width: 36px; height: 36px; border-radius: 6px; background: #fee2e2; color: #dc2626; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 0.75rem; flex-shrink: 0; margin-top: 4px;">
                          PDF
                        </div>
                        <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.45rem;">
                          <div>
                            <label class="form-hint" style="font-weight: 700; color: var(--text-main); margin-bottom: 2px; display: block;">Título / Nombre del Anexo (se mostrará en la separata y listado):</label>
                            <input type="text" class="form-control annex-nombre-input" value="${escapeHtml(pdf.nombre || '')}" placeholder="Ej: Plano de Replanteo de Cubierta, Informe de Ensayos a 28 días..." style="font-weight: 600; font-size: 0.88rem;" />
                          </div>
                          <div>
                            <label class="form-hint" style="margin-bottom: 2px; display: block;">Descripción del anexo / contenido del PDF:</label>
                            <input type="text" class="form-control annex-desc-input" value="${escapeHtml(pdf.descripcion || '')}" placeholder="Ej: Entregado por el Jefe de Obra en la visita; ensayos conformes..." style="font-size: 0.82rem;" />
                          </div>
                          <div style="font-size: 0.74rem; color: var(--text-muted); display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                            <span>Archivo original: <strong>${escapeHtml(pdf.archivo || pdf.nombre || 'documento.pdf')}</strong></span>
                            <span>•</span>
                            <span>${formatFileSize(pdf.tamano)}</span>
                            <span>•</span>
                            <span>Añadido el ${pdf.fecha || ''}</span>
                          </div>
                        </div>
                        <div style="display: flex; flex-direction: column; gap: 0.4rem; flex-shrink: 0;">
                          <button type="button" class="btn btn-ghost btn-sm btn-view-pdf-annex" data-index="${pIdx}" title="Ver o descargar este PDF adjunto">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                            <span>Ver</span>
                          </button>
                          <button type="button" class="btn btn-ghost btn-sm btn-delete-pdf-annex" data-index="${pIdx}" title="Eliminar anexo" style="color: var(--color-danger);">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                            <span>Borrar</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  `).join('') : `
                    <div style="text-align: center; padding: 1.25rem; color: var(--text-muted); font-size: 0.85rem; background: var(--bg-surface); border: 1px dashed var(--border-light); border-radius: var(--radius-sm);">
                      No se han adjuntado documentos PDF adicionales todavía.
                    </div>
                  `}
                </div>

              </div>
            </div>

            <div class="editor-bottom-bar" style="display: flex; justify-content: flex-end; align-items: center; gap: 0.75rem; padding: 1.5rem 0; margin-top: 2rem; border-top: 1px solid var(--border-light);">
              ${isAiEnabled() ? renderAiButtonHtml("Asistente IA (Voz / Doc)", "btn-ai-acta-bot") : ""}
              <button type="button" class="btn btn-secondary btn-sm" id="btn-save-acta-bottom" style="border-color: var(--primary); color: var(--primary); font-weight: 600;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
                Guardar
              </button>
              <button type="button" class="btn btn-primary" id="btn-save-back-acta-bottom">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>
                Guardar y volver
              </button>
            </div>

          </form>

        </div>
      </div>
    `;

    wireEvents();
  }

  function collectFormData() {
    // Basic fields
    actaData.numero = parseInt(container.querySelector('#input-numero').value, 10) || 1;
    actaData.fecha = container.querySelector('#input-fecha').value;
    actaData.estado = container.querySelector('#input-estado').value;

    if (isReunion) {
      actaData.tipoDocumento = 'reunion';
      actaData.hora = container.querySelector('#input-hora')?.value || actaData.hora || '10:00';
      actaData.tipoModalidad = container.querySelector('#input-tipo-reunion')?.value || actaData.tipoModalidad || 'Presencial';
      actaData.lugar = container.querySelector('#input-lugar')?.value || actaData.lugar || '';
    }

    // Los datos del expediente son del expediente y proceden de la obra activa
    if (currentObra) {
      actaData.expediente = currentObra.expediente || actaData.expediente;
      actaData.obra = currentObra.titulo || actaData.obra;
      actaData.obraTitulo = currentObra.titulo || actaData.obraTitulo || actaData.obra;
      actaData.situacion = currentObra.situacion || actaData.situacion;
    }

    // Asistentes
    const asistentes = [];
    container.querySelectorAll('#asistentes-list .repeater-item').forEach(item => {
      const nombreInput = item.querySelector('.asist-nombre');
      const cargoInput = item.querySelector('.asist-cargo');
      const entidadInput = item.querySelector('.asist-entidad');
      const firmaChk = item.querySelector('.asist-firma');

      const nombre = nombreInput ? nombreInput.value.trim() : '';
      const cargo = cargoInput ? cargoInput.value.trim() : '';
      const entidad = entidadInput ? entidadInput.value.trim() : '';
      const firma = Boolean(firmaChk && firmaChk.checked);

      if (nombre || cargo) {
        const entry = {
          id: item.dataset.id || `asist-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
          nombre,
          cargo,
          entidad,
          asistio: true, // Si está en la lista es porque asiste
          firma
        };
        if (item.dataset.agenteId) {
          entry.agenteId = item.dataset.agenteId;
        }
        asistentes.push(entry);
      }
    });
    actaData.asistentes = asistentes;

    // Apartados & Secciones
    const apartados = [];
    container.querySelectorAll('.apartado-card').forEach(apCard => {
      const apId = apCard.dataset.id || `ap-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
      const titulo = apCard.querySelector('.apartado-titulo-input').value.trim();
      const secciones = [];
      apCard.querySelectorAll('.seccion-card').forEach(secCard => {
        const secId = secCard.dataset.id || `sec-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
        const secTitulo = secCard.querySelector('.seccion-titulo-input').value.trim();
        const editorDiv = secCard.querySelector('.rich-editor-content');
        const secTexto = editorDiv ? editorDiv.innerHTML.trim() : '';
        secciones.push({
          id: secId,
          titulo: secTitulo,
          texto: secTexto
        });
      });
      apartados.push({
        id: apId,
        titulo: titulo,
        secciones: secciones
      });
    });
    actaData.apartados = apartados;

    // Sincronizar campos legados para vistas que los consulten (y limpiarlos si se borraron apartados/secciones)
    if (apartados.length > 0) {
      actaData.cuestionesTratadas = (apartados[0].secciones || []).map(s => ({
        id: s.id,
        subtitulo: s.titulo,
        puntos: s.texto ? [s.texto] : []
      }));
      const segAp = apartados.find(a => (a.titulo || '').toLowerCase().includes('segur'));
      actaData.indicacionesSeguridad = segAp
        ? (segAp.secciones || []).flatMap(s => s.texto ? s.texto.split('\n').filter(Boolean) : [])
        : [];
      const actAp = apartados.find(a => (a.titulo || '').toLowerCase().includes('previst') || (a.titulo || '').toLowerCase().includes('actua'));
      actaData.actuacionesPrevistas = actAp
        ? (actAp.secciones || []).flatMap(s => s.texto ? s.texto.split('\n').filter(Boolean) : [])
        : [];
    } else {
      actaData.cuestionesTratadas = [];
      actaData.indicacionesSeguridad = [];
      actaData.actuacionesPrevistas = [];
    }

    // Firmas automáticamente generadas a partir de los asistentes que asisten y firman
    actaData.firmas = asistentes
      .filter(a => a.asistio && a.firma)
      .map(a => ({
        asistenteId: a.id,
        nombre: a.nombre,
        cargo: a.cargo || 'Dirección Facultativa',
        texto: `Fdo. ${a.nombre || ''} (${a.cargo || ''})`
      }));

    // Photos metadata
    actaData.fotos = Array.isArray(actaData.fotos) ? actaData.fotos : [];
    container.querySelectorAll('#photos-grid .photo-card').forEach(card => {
      const idx = parseInt(card.dataset.index, 10);
      if (actaData.fotos && actaData.fotos[idx]) {
        const dVal = card.querySelector('.photo-date-input')?.value;
        const descVal = card.querySelector('.photo-desc-input')?.value;
        if (dVal !== undefined) actaData.fotos[idx].fecha = dVal;
        if (descVal !== undefined) actaData.fotos[idx].descripcion = descVal.trim();
      }
    });

    // PDF Annexes metadata (nombre and descripcion)
    container.querySelectorAll('#pdf-annexes-list .pdf-annex-item').forEach(item => {
      const idx = parseInt(item.dataset.index, 10);
      if (actaData.anexosPdf && actaData.anexosPdf[idx]) {
        const nomVal = item.querySelector('.annex-nombre-input')?.value.trim();
        const descVal = item.querySelector('.annex-desc-input')?.value.trim();
        actaData.anexosPdf[idx].nombre = nomVal || actaData.anexosPdf[idx].archivo || 'Documento Anexo';
        actaData.anexosPdf[idx].descripcion = descVal || '';
      }
    });

    return actaData;
  }

  function openAgentesSelectorModal() {
    // Mostrar EXCLUSIVAMENTE los agentes asignados a la obra/proyecto activo
    const obraAgentes = Array.isArray(currentObra?.agentes) ? currentObra.agentes : [];
    const allDbAgentes = db.getAgentes() || [];

    const unifiedMap = new Map();

    obraAgentes.forEach(oa => {
      const dbMatch = allDbAgentes.find(a =>
        String(a.id) === String(oa.agenteId || oa.id) ||
        (a.nombre && oa.nombre && a.nombre.trim().toLowerCase() === oa.nombre.trim().toLowerCase())
      );
      const nombre = (dbMatch?.nombre || oa.nombre || '').trim();
      const key = (dbMatch?.id || oa.agenteId || oa.id || nombre).toString().toLowerCase();
      if (!nombre) return;
      unifiedMap.set(key, {
        id: dbMatch?.id || oa.agenteId || oa.id || `ag-${Math.random().toString(36).substr(2, 6)}`,
        nombre,
        cargo: dbMatch?.cargoHabitual || oa.cargo || oa.rol || 'Agente de Obra',
        entidad: dbMatch?.entidad || oa.entidad || dbMatch?.empresa || '',
        email: dbMatch?.email || oa.email || '',
        colorFondo: dbMatch?.colorFondo || oa.colorFondo,
        iniciales: dbMatch?.iniciales || oa.iniciales,
        isFromObra: true
      });
    });

    const candidateList = Array.from(unifiedMap.values());

    if (candidateList.length === 0) {
      showToast('Non hai axentes asignados a este proxecto. Pode asignalos na ficha do expediente ou engadir asistentes externos co botón "+ Engadir asistente".', 'info', 5000);
      return;
    }

    // Detectar cuáles ya están añadidos en la lista actual de asistentes
    const currentAttendeeNames = new Set(
      (actaData.asistentes || []).map(a => (a.nombre || '').trim().toLowerCase()).filter(Boolean)
    );
    const currentAttendeeAgentIds = new Set(
      (actaData.asistentes || []).map(a => String(a.agenteId || '')).filter(Boolean)
    );

    const contentHtml = `
      <div style="display: flex; flex-direction: column; gap: 0.85rem;">
        <div style="font-size: 0.88rem; color: var(--text-secondary); line-height: 1.45;">
          Seleccione os axentes que desexe incorporar como asistentes. A opción de firma activarase automaticamente para os cargos con sinatura oficial habitual.
        </div>

        <!-- Buscador -->
        <div style="position: relative;">
          <input 
            type="text" 
            id="modal-filter-agentes" 
            class="form-control" 
            placeholder="🔍 Buscar por nome, cargo ou empresa..." 
            style="padding-left: 0.85rem; font-size: 0.9rem;"
          />
        </div>

        <!-- Botones de selección rápida -->
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.25rem 0.1rem;">
          <div style="font-size: 0.78rem; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;">
            Axentes dispoñibles (<span id="modal-agentes-count">${candidateList.length}</span>)
          </div>
          <div style="display: flex; gap: 0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-modal-select-all" style="padding: 0.2rem 0.55rem; font-size: 0.75rem;">Seleccionar dispoñibles</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-modal-deselect-all" style="padding: 0.2rem 0.55rem; font-size: 0.75rem;">Deseleccionar</button>
          </div>
        </div>

        <!-- Listado de agentes -->
        <div id="modal-agentes-scroll" style="max-height: 380px; overflow-y: auto; border: 1px solid var(--border-light, #e2e8f0); border-radius: var(--radius-sm, 6px); background: #fff;">
          ${candidateList.map((ag, i) => {
            const isAlreadyAdded = currentAttendeeAgentIds.has(String(ag.id)) || currentAttendeeNames.has(ag.nombre.trim().toLowerCase());
            const avatarHtml = renderAgentAvatarHtml(ag, { size: 36 });
            return `
              <label 
                class="modal-agente-row" 
                data-name="${escapeHtml(ag.nombre.toLowerCase())}" 
                data-cargo="${escapeHtml(ag.cargo.toLowerCase())}" 
                data-entidad="${escapeHtml(ag.entidad.toLowerCase())}" 
                style="display: flex; align-items: center; gap: 0.75rem; padding: 0.65rem 0.85rem; border-bottom: 1px solid var(--border-light, #f1f5f9); cursor: ${isAlreadyAdded ? 'not-allowed' : 'pointer'}; background: ${isAlreadyAdded ? '#f8fafc' : '#fff'}; transition: background 0.15s ease;"
              >
                <input 
                  type="checkbox" 
                  class="modal-agente-chk" 
                  data-idx="${i}" 
                  ${isAlreadyAdded ? 'checked disabled' : ''} 
                  style="cursor: ${isAlreadyAdded ? 'not-allowed' : 'pointer'}; width: 16px; height: 16px;"
                />
                <div style="flex-shrink: 0;">${avatarHtml}</div>
                <div style="flex: 1; min-width: 0;">
                  <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <div style="font-weight: 600; font-size: 0.88rem; color: ${isAlreadyAdded ? 'var(--text-muted)' : 'var(--text-main)'}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                      ${escapeHtml(ag.nombre)}
                    </div>
                    ${ag.isFromObra ? `<span style="font-size: 0.68rem; background: #eff6ff; color: #1d4ed8; padding: 1px 5px; border-radius: 4px; font-weight: 600;">Obra</span>` : ''}
                    ${isAlreadyAdded ? `<span style="font-size: 0.68rem; background: #f1f5f9; color: #64748b; padding: 1px 5px; border-radius: 4px; font-weight: 500;">Xa na lista</span>` : ''}
                  </div>
                  <div style="font-size: 0.76rem; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                    ${escapeHtml(ag.cargo)}${ag.entidad ? ` · <span style="color: var(--text-muted);">${escapeHtml(ag.entidad)}</span>` : ''}
                  </div>
                </div>
              </label>
            `;
          }).join('')}
        </div>
      </div>
    `;

    const footerHtml = `
      <button class="btn btn-secondary" id="modal-agentes-cancel-btn">Cancelar</button>
      <button class="btn btn-primary" id="modal-agentes-add-btn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>
        Engadir Seleccionados
      </button>
    `;

    const { backdrop, close } = modal.open({
      title: 'Engadir Axentes do Proxecto',
      contentHtml,
      footerHtml,
      size: 'md',
      closeOnBackdrop: true
    });

    // Búsqueda en tiempo real
    const filterInput = backdrop.querySelector('#modal-filter-agentes');
    if (filterInput) {
      filterInput.focus();
      filterInput.oninput = (e) => {
        const query = e.target.value.toLowerCase().trim();
        const rows = backdrop.querySelectorAll('.modal-agente-row');
        let visibleCount = 0;
        rows.forEach(row => {
          const match = !query ||
            row.dataset.name.includes(query) ||
            row.dataset.cargo.includes(query) ||
            row.dataset.entidad.includes(query);
          row.style.display = match ? 'flex' : 'none';
          if (match) visibleCount++;
        });
        const countSpan = backdrop.querySelector('#modal-agentes-count');
        if (countSpan) countSpan.textContent = visibleCount;
      };
    }

    // Seleccionar todos / deseleccionar
    const btnSelectAll = backdrop.querySelector('#btn-modal-select-all');
    if (btnSelectAll) {
      btnSelectAll.onclick = () => {
        backdrop.querySelectorAll('.modal-agente-chk:not(:disabled)').forEach(chk => {
          const row = chk.closest('.modal-agente-row');
          if (row && row.style.display !== 'none') {
            chk.checked = true;
          }
        });
      };
    }

    const btnDeselectAll = backdrop.querySelector('#btn-modal-deselect-all');
    if (btnDeselectAll) {
      btnDeselectAll.onclick = () => {
        backdrop.querySelectorAll('.modal-agente-chk:not(:disabled)').forEach(chk => {
          chk.checked = false;
        });
      };
    }

    // Cancelar
    const btnCancel = backdrop.querySelector('#modal-agentes-cancel-btn');
    if (btnCancel) btnCancel.onclick = close;

    // Confirmar e engadir
    const btnAdd = backdrop.querySelector('#modal-agentes-add-btn');
    if (btnAdd) {
      btnAdd.onclick = () => {
        const checkedBoxes = Array.from(backdrop.querySelectorAll('.modal-agente-chk:checked:not(:disabled)'));
        if (checkedBoxes.length === 0) {
          showToast('Seleccione polo menos un axente para engadir', 'info');
          return;
        }

        let addedCount = 0;
        checkedBoxes.forEach(chk => {
          const idx = parseInt(chk.dataset.idx, 10);
          const ag = candidateList[idx];
          if (!ag) return;

          actaData.asistentes.push({
            id: `asist-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
            agenteId: ag.id,
            nombre: ag.nombre,
            cargo: ag.cargo,
            entidad: ag.entidad,
            asistio: true, // Se se engade á lista é porque asiste
            firma: isDefaultSignerRole(ag.cargo, ag.entidad)
          });
          addedCount++;
        });

        close();
        render();
        showToast(`${addedCount} axente(s) engadido(s) como asistentes`, 'success');
      };
    }
  }

  function wireEvents() {
    const formEl = container.querySelector('#acta-form');
    if (formEl) {
      formEl.addEventListener('input', () => { window.__antaEditorDirty = true; });
      formEl.addEventListener('change', () => { window.__antaEditorDirty = true; });
    }

    // Botón + Engadir axente
    const btnAddAgente = container.querySelector('#btn-add-agente');
    if (btnAddAgente) {
      btnAddAgente.onclick = () => {
        collectFormData();
        openAgentesSelectorModal();
      };
    }

    // Botón + Engadir asistente
    const btnAddAsistente = container.querySelector('#btn-add-asistente');
    if (btnAddAsistente) {
      btnAddAsistente.onclick = () => {
        collectFormData();
        actaData.asistentes.push({
          id: `asist-${Date.now()}`,
          nombre: '',
          cargo: '',
          entidad: '',
          asistio: true,
          firma: false
        });
        window.__antaEditorDirty = true;
        render();
        setTimeout(() => {
          const list = container.querySelectorAll('#asistentes-list .asist-nombre');
          if (list.length) list[list.length - 1].focus();
        }, 50);
      };
    }

    // Remove Asistente (con advertencia obligatoria de borrado)
    container.querySelectorAll('.remove-asistente').forEach(btn => {
      btn.onclick = (e) => {
        const item = e.target.closest('.repeater-item');
        const idx = parseInt(item.dataset.index, 10);
        const nombreVal = item.querySelector('.asist-nombre')?.value.trim() || actaData.asistentes[idx]?.nombre || `Asistente #${idx + 1}`;
        modal.confirmDelete({
          title: 'Confirmar Eliminación de Asistente',
          message: '¿Está seguro de que desea eliminar este asistente de la lista?',
          itemName: nombreVal,
          confirmText: 'Eliminar asistente',
          onConfirm: () => {
            collectFormData();
            actaData.asistentes.splice(idx, 1);
            window.__antaEditorDirty = true;
            render();
            showToast('Asistente eliminado', 'info');
          }
        });
      };
    });

    // Toggle Firma en la fila
    container.querySelectorAll('#asistentes-list .asist-firma').forEach(chk => {
      chk.onchange = (e) => {
        const item = e.target.closest('.repeater-item');
        if (!item) return;
        const idx = parseInt(item.dataset.index, 10);
        if (actaData.asistentes && actaData.asistentes[idx]) {
          actaData.asistentes[idx].firma = e.target.checked;
        }
        window.__antaEditorDirty = true;
        if (isReunion) {
          collectFormData();
          render();
        }
      };
    });

    // Add Apartado (Top & Bottom buttons)
    const onAddApartado = () => {
      collectFormData();
      actaData.apartados.push({
        id: `ap-${Date.now()}`,
        titulo: '',
        secciones: [
          {
            id: `sec-${Date.now()}-1`,
            titulo: '',
            texto: ''
          }
        ]
      });
      window.__antaEditorDirty = true;
      render();
      const apCards = container.querySelectorAll('.apartado-card');
      if (apCards.length) {
        apCards[apCards.length - 1].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };

    const btnAddApTop = container.querySelector('#btn-add-apartado-top');
    if (btnAddApTop) btnAddApTop.onclick = onAddApartado;

    const btnAddApBottom = container.querySelector('.btn-add-apartado');
    if (btnAddApBottom) btnAddApBottom.onclick = onAddApartado;

    // Move Apartado Up
    container.querySelectorAll('.btn-move-apartado-up').forEach(btn => {
      btn.onclick = (e) => {
        collectFormData();
        const card = e.target.closest('.apartado-card');
        const idx = parseInt(card.dataset.apartadoIndex, 10);
        if (idx > 0) {
          const temp = actaData.apartados[idx];
          actaData.apartados[idx] = actaData.apartados[idx - 1];
          actaData.apartados[idx - 1] = temp;
          window.__antaEditorDirty = true;
          render();
        }
      };
    });

    // Move Apartado Down
    container.querySelectorAll('.btn-move-apartado-down').forEach(btn => {
      btn.onclick = (e) => {
        collectFormData();
        const card = e.target.closest('.apartado-card');
        const idx = parseInt(card.dataset.apartadoIndex, 10);
        if (idx < actaData.apartados.length - 1) {
          const temp = actaData.apartados[idx];
          actaData.apartados[idx] = actaData.apartados[idx + 1];
          actaData.apartados[idx + 1] = temp;
          window.__antaEditorDirty = true;
          render();
        }
      };
    });

    // Delete Apartado (con advertencia obligatoria de borrado)
    container.querySelectorAll('.btn-delete-apartado').forEach(btn => {
      btn.onclick = (e) => {
        const card = e.target.closest('.apartado-card');
        const idx = parseInt(card.dataset.apartadoIndex, 10);
        const apTitle = card.querySelector('.apartado-titulo-input')?.value.trim() || actaData.apartados[idx]?.titulo || `Apartado ${idx + 1}`;
        modal.confirmDelete({
          title: 'Confirmar Eliminación de Apartado',
          message: `¿Está seguro de que desea eliminar el Apartado ${idx + 1} y todas sus secciones?`,
          itemName: `${idx + 1}_ ${apTitle}`,
          confirmText: 'Eliminar apartado',
          onConfirm: () => {
            collectFormData();
            actaData.apartados.splice(idx, 1);
            window.__antaEditorDirty = true;
            render();
            showToast('Apartado eliminado correctamente', 'info');
          }
        });
      };
    });

    // Add Section inside an Apartado
    container.querySelectorAll('.btn-add-seccion').forEach(btn => {
      btn.onclick = (e) => {
        collectFormData();
        const apCard = e.target.closest('.apartado-card');
        const apIdx = parseInt(apCard.dataset.apartadoIndex, 10);
        const ap = actaData.apartados[apIdx];
        if (ap) {
          if (!ap.secciones) ap.secciones = [];
          ap.secciones.push({
            id: `sec-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
            titulo: '',
            texto: ''
          });
          window.__antaEditorDirty = true;
          render();
        }
      };
    });

    // Move Section Up
    container.querySelectorAll('.btn-move-seccion-up').forEach(btn => {
      btn.onclick = (e) => {
        collectFormData();
        const apCard = e.target.closest('.apartado-card');
        const apIdx = parseInt(apCard.dataset.apartadoIndex, 10);
        const secCard = e.target.closest('.seccion-card');
        const secIdx = parseInt(secCard.dataset.seccionIndex, 10);
        const ap = actaData.apartados[apIdx];
        if (ap && secIdx > 0) {
          const temp = ap.secciones[secIdx];
          ap.secciones[secIdx] = ap.secciones[secIdx - 1];
          ap.secciones[secIdx - 1] = temp;
          window.__antaEditorDirty = true;
          render();
        }
      };
    });

    // Move Section Down
    container.querySelectorAll('.btn-move-seccion-down').forEach(btn => {
      btn.onclick = (e) => {
        collectFormData();
        const apCard = e.target.closest('.apartado-card');
        const apIdx = parseInt(apCard.dataset.apartadoIndex, 10);
        const secCard = e.target.closest('.seccion-card');
        const secIdx = parseInt(secCard.dataset.seccionIndex, 10);
        const ap = actaData.apartados[apIdx];
        if (ap && secIdx < ap.secciones.length - 1) {
          const temp = ap.secciones[secIdx];
          ap.secciones[secIdx] = ap.secciones[secIdx + 1];
          ap.secciones[secIdx + 1] = temp;
          window.__antaEditorDirty = true;
          render();
        }
      };
    });

    // Delete Section (con advertencia obligatoria de borrado)
    container.querySelectorAll('.btn-delete-seccion').forEach(btn => {
      btn.onclick = (e) => {
        const apCard = e.target.closest('.apartado-card');
        const apIdx = parseInt(apCard.dataset.apartadoIndex, 10);
        const secCard = e.target.closest('.seccion-card');
        const secIdx = parseInt(secCard.dataset.seccionIndex, 10);
        const secTitle = secCard.querySelector('.seccion-titulo-input')?.value.trim() || actaData.apartados[apIdx]?.secciones?.[secIdx]?.titulo || `Sección ${apIdx + 1}.${secIdx + 1}`;
        modal.confirmDelete({
          title: 'Confirmar Eliminación de Sección',
          message: `¿Está seguro de que desea eliminar la sección ${apIdx + 1}.${secIdx + 1} y su contenido?`,
          itemName: `${apIdx + 1}.${secIdx + 1}_ ${secTitle}`,
          confirmText: 'Eliminar sección',
          onConfirm: () => {
            collectFormData();
            const ap = actaData.apartados[apIdx];
            if (ap && Array.isArray(ap.secciones)) {
              ap.secciones.splice(secIdx, 1);
              window.__antaEditorDirty = true;
              render();
              showToast('Sección eliminada correctamente', 'info');
            }
          }
        });
      };
    });

    // Wire Formatting Toolbar Toggle Tabs (Pestaña Formato)
    container.querySelectorAll('.rich-tab-toggle-btn').forEach(btn => {
      btn.onclick = (e) => {
        e.preventDefault();
        const seccionBody = btn.closest('.seccion-card-body') || btn.parentElement.parentElement;
        const toolbar = seccionBody ? seccionBody.querySelector('.rich-editor-toolbar') : null;
        if (!toolbar) return;
        const isHidden = toolbar.style.display === 'none' || getComputedStyle(toolbar).display === 'none';
        if (isHidden) {
          toolbar.style.display = 'flex';
          btn.classList.add('active');
          const arrow = btn.querySelector('.toggle-arrow');
          if (arrow) arrow.textContent = '▴';
        } else {
          toolbar.style.display = 'none';
          btn.classList.remove('active');
          const arrow = btn.querySelector('.toggle-arrow');
          if (arrow) arrow.textContent = '▾';
        }
      };
    });

    // Wire Rich Text Toolbars & Paste Handlers
    container.querySelectorAll('.rich-editor-container').forEach(richBox => {
      const editor = richBox.querySelector('.rich-editor-content');
      if (!editor) return;

      richBox.querySelectorAll('.btn-fmt-bold').forEach(b => {
        b.onmousedown = (e) => { e.preventDefault(); document.execCommand('bold', false, null); };
      });
      richBox.querySelectorAll('.btn-fmt-italic').forEach(b => {
        b.onmousedown = (e) => { e.preventDefault(); document.execCommand('italic', false, null); };
      });
      richBox.querySelectorAll('.btn-fmt-underline').forEach(b => {
        b.onmousedown = (e) => { e.preventDefault(); document.execCommand('underline', false, null); };
      });
      richBox.querySelectorAll('.btn-fmt-ul').forEach(b => {
        b.onmousedown = (e) => { e.preventDefault(); document.execCommand('insertUnorderedList', false, null); };
      });
      richBox.querySelectorAll('.btn-fmt-ol').forEach(b => {
        b.onmousedown = (e) => { e.preventDefault(); document.execCommand('insertOrderedList', false, null); };
      });
      richBox.querySelectorAll('.btn-fmt-clear').forEach(b => {
        b.onmousedown = (e) => { e.preventDefault(); document.execCommand('removeFormat', false, null); };
      });
      richBox.querySelectorAll('.btn-color').forEach(b => {
        b.onmousedown = (e) => {
          e.preventDefault();
          const color = b.dataset.color;
          document.execCommand('foreColor', false, color);
        };
      });

      // Smart Paste Handler
      editor.onpaste = async (e) => {
        const clipboardData = e.clipboardData || window.clipboardData;
        if (!clipboardData) return;

        // 1. Detect image in clipboard
        const items = Array.from(clipboardData.items || []);
        const imgItem = items.find(it => it.type && it.type.startsWith('image/'));
        if (imgItem) {
          e.preventDefault();
          const file = imgItem.getAsFile();
          if (file) {
            showToast('Optimizando e incrustando imagen pegada...', 'info');
            try {
              const compressedUrl = await compressPastedImage(file);
              document.execCommand('insertImage', false, compressedUrl);
              showToast('Imagen comprimida pegada en el texto', 'success');
            } catch (err) {
              console.error('Error al comprimir imagen pegada:', err);
            }
          }
          return;
        }

        // 2. Detect HTML (Word / Excel / Web)
        const html = clipboardData.getData('text/html');
        if (html && (html.includes('Mso') || html.includes('table') || html.includes('<!--[if') || html.includes('<ul') || html.includes('<ol') || html.includes('<p') || html.includes('<div'))) {
          e.preventDefault();
          const cleanedHtml = cleanWordHtml(html);
          document.execCommand('insertHTML', false, cleanedHtml);
          showToast('Contenido adaptado y formateado correctamente', 'info');
          return;
        }

        // 3. Plain text paste: unwrap hard line breaks from PDF/notes and format lists
        const text = clipboardData.getData('text/plain');
        if (text) {
          e.preventDefault();
          const cleanedTextHtml = cleanPastedPlainText(text);
          document.execCommand('insertHTML', false, cleanedTextHtml);
          return;
        }
      };
    });

    // Evitar que el navegador abra archivos arrastrados fuera de la zona
    const preventWindowDrag = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('dragover', preventWindowDrag);
    window.addEventListener('drop', preventWindowDrag);

    // Photo Dropzone and File Picker
    const fileInput = container.querySelector('#photo-file-input');
    const dropZone = container.querySelector('#drop-zone');

    if (dropZone && fileInput) {
      dropZone.style.cursor = 'pointer';
      dropZone.onclick = (e) => {
        if (e.target !== fileInput && !e.target.closest('button')) {
          fileInput.click();
        }
      };
    }

    const processPhotoFiles = async (files) => {
      const imgFiles = Array.from(files).filter(f => f.type.startsWith('image/'));
      if (!imgFiles.length) {
        showToast('Seleccione archivos de imagen válidos (JPG, PNG, WebP)', 'warning');
        return;
      }

      showToast(`Procesando y optimizando ${imgFiles.length} fotografía(s)...`, 'info');
      collectFormData();
      if (!Array.isArray(actaData.fotos)) actaData.fotos = [];

      for (const file of imgFiles) {
        try {
          const compressedUrl = await db.compressImage(file);
          const visitFecha = container.querySelector('#input-fecha')?.value || actaData.fecha || new Date().toISOString().split('T')[0];
          actaData.fotos.push({
            id: `foto-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
            url: compressedUrl,
            fecha: visitFecha,
            fechaManual: false,
            descripcion: '',
            categoria: 'Obra'
          });
        } catch (err) {
          console.error('Error al optimizar foto:', err);
        }
      }

      render();
      showToast('Fotografía(s) añadida(s) correctamente', 'success');
    };

    if (fileInput) {
      fileInput.onchange = async (e) => {
        await processPhotoFiles(e.target.files);
        fileInput.value = '';
      };
    }

    if (dropZone) {
      dropZone.ondragover = (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
      };
      dropZone.ondragleave = () => {
        dropZone.classList.remove('drag-over');
      };
      dropZone.ondrop = async (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        await processPhotoFiles(e.dataTransfer.files);
      };
    }

    // Sincronizar automáticamente los pies de foto cuando cambia la fecha de la visita
    const visitDateInput = container.querySelector('#input-fecha');
    if (visitDateInput) {
      const syncPhotosWithVisitDate = () => {
        const oldDate = actaData.fecha || '';
        const newDate = visitDateInput.value || '';
        actaData.fecha = newDate;
        if (!newDate || !Array.isArray(actaData.fotos)) return;
        actaData.fotos.forEach((foto, idx) => {
          if (!foto) return;
          if (foto.fechaManual !== true || (oldDate && foto.fecha === oldDate)) {
            foto.fecha = newDate;
            foto.fechaManual = false;
            const card = container.querySelector(`#photos-grid .photo-card[data-index="${idx}"]`);
            const dInp = card?.querySelector('.photo-date-input');
            if (dInp && dInp.value !== newDate) {
              dInp.value = newDate;
            }
          }
        });
        window.__antaEditorDirty = true;
      };
      visitDateInput.onchange = syncPhotosWithVisitDate;
      visitDateInput.oninput = syncPhotosWithVisitDate;
    }

    // Sincronización en vivo de fecha y descripción de fotos
    container.querySelectorAll('#photos-grid .photo-card').forEach(card => {
      const idx = parseInt(card.dataset.index, 10);
      const dInp = card.querySelector('.photo-date-input');
      const descInp = card.querySelector('.photo-desc-input');
      if (dInp) {
        const onManualPhotoDate = () => {
          if (actaData.fotos && actaData.fotos[idx]) {
            const currentVisitDate = container.querySelector('#input-fecha')?.value || actaData.fecha || '';
            actaData.fotos[idx].fecha = dInp.value;
            actaData.fotos[idx].fechaManual = Boolean(dInp.value && currentVisitDate && dInp.value !== currentVisitDate);
          }
        };
        dInp.oninput = onManualPhotoDate;
        dInp.onchange = onManualPhotoDate;
      }
      if (descInp) {
        descInp.oninput = () => {
          if (actaData.fotos && actaData.fotos[idx]) {
            actaData.fotos[idx].descripcion = descInp.value.trim();
          }
        };
      }
    });

    // View Large Photo Modal
    container.querySelectorAll('.view-photo').forEach(btn => {
      btn.onclick = (e) => {
        const card = e.target.closest('.photo-card');
        const idx = parseInt(card.dataset.index, 10);
        const foto = actaData.fotos[idx];
        if (foto) {
          modal.alert({
            title: `Fotografía ${idx + 1} - Acta nº ${actaData.numero}`,
            message: `
              <div style="text-align: center;">
                <img src="${foto.url}" style="max-width: 100%; max-height: 70vh; border-radius: var(--radius-sm); box-shadow: var(--shadow-md);" />
                ${foto.descripcion ? `<p style="margin-top: 1rem; font-weight: 500; color: var(--text-main);">${escapeHtml(foto.descripcion)}</p>` : ''}
                <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.25rem;">Fecha: ${formatDate(foto.fecha)}</div>
              </div>
            `
          });
        }
      };
    });

    // Remove Photo (con advertencia obligatoria de borrado)
    container.querySelectorAll('.remove-photo').forEach(btn => {
      btn.onclick = (e) => {
        const card = e.target.closest('.photo-card');
        const idx = parseInt(card.dataset.index, 10);
        const desc = card.querySelector('.photo-desc-input')?.value.trim() || actaData.fotos[idx]?.descripcion || `Fotografía #${idx + 1}`;
        modal.confirmDelete({
          title: 'Confirmar Eliminación de Fotografía',
          message: '¿Está seguro de que desea eliminar esta fotografía del reportaje?',
          itemName: desc,
          confirmText: 'Eliminar fotografía',
          onConfirm: () => {
            collectFormData();
            actaData.fotos.splice(idx, 1);
            window.__antaEditorDirty = true;
            render();
            showToast('Fotografía eliminada', 'info');
          }
        });
      };
    });

    // PDF Annexes File Input and Dropzone
    const pdfFileInput = container.querySelector('#pdf-file-input');
    const pdfDropZone = container.querySelector('#pdf-drop-zone');

    const handlePdfFiles = async (files) => {
      const pdfFiles = Array.from(files).filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
      if (!pdfFiles.length) {
        showToast('Seleccione archivos en formato PDF', 'warning');
        return;
      }

      showToast(`Procesando ${pdfFiles.length} documento(s) PDF adjunto(s)...`, 'info');
      collectFormData();

      for (const file of pdfFiles) {
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          const fileId = `pdf-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
          await db.savePdfFile(fileId, dataUrl, file.name, file.size);

          const cleanTitle = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
          if (!actaData.anexosPdf) actaData.anexosPdf = [];
          actaData.anexosPdf.push({
            id: fileId,
            nombre: cleanTitle || file.name,
            archivo: file.name,
            descripcion: '',
            tamano: file.size,
            fecha: new Date().toISOString().split('T')[0],
            url: dataUrl
          });
        } catch (err) {
          console.error('Error al guardar archivo PDF:', err);
        }
      }

      render();
      showToast('Documento(s) PDF adjuntado(s) correctamente', 'success');
    };

    if (pdfFileInput) {
      pdfFileInput.onchange = (e) => {
        handlePdfFiles(e.target.files);
      };
    }

    if (pdfDropZone) {
      pdfDropZone.ondragover = (e) => {
        e.preventDefault();
        pdfDropZone.classList.add('drag-over');
      };
      pdfDropZone.ondragleave = () => {
        pdfDropZone.classList.remove('drag-over');
      };
      pdfDropZone.ondrop = (e) => {
        e.preventDefault();
        pdfDropZone.classList.remove('drag-over');
        handlePdfFiles(e.dataTransfer.files);
      };
    }

    // View PDF Annex
    container.querySelectorAll('.btn-view-pdf-annex').forEach(btn => {
      btn.onclick = async () => {
        const idx = parseInt(btn.dataset.index, 10);
        const item = actaData.anexosPdf[idx];
        if (!item) return;

        let dataUrl = item.url;
        if (!dataUrl && item.id) {
          const stored = await db.getPdfFile(item.id);
          dataUrl = stored ? stored.dataUrl : null;
        }

        if (dataUrl) {
          try {
            const arr = dataUrl.split(',');
            const mime = arr[0].match(/:(.*?);/)[1];
            const bstr = atob(arr[1]);
            let n = bstr.length;
            const u8arr = new Uint8Array(n);
            while (n--) {
              u8arr[n] = bstr.charCodeAt(n);
            }
            const blob = new Blob([u8arr], { type: mime });
            const blobUrl = URL.createObjectURL(blob);
            window.open(blobUrl, '_blank');
          } catch {
            window.open(dataUrl, '_blank');
          }
        } else {
          showToast('No se pudo cargar el archivo PDF', 'error');
        }
      };
    });

    // Delete PDF Annex (con advertencia obligatoria de borrado)
    container.querySelectorAll('.btn-delete-pdf-annex').forEach(btn => {
      btn.onclick = () => {
        const idx = parseInt(btn.dataset.index, 10);
        const item = actaData.anexosPdf[idx];
        modal.confirmDelete({
          title: 'Confirmar Eliminación de Anexo PDF',
          message: '¿Está seguro de que desea eliminar este documento anexo en PDF?',
          itemName: item?.nombre || item?.archivo || 'Documento PDF',
          confirmText: 'Eliminar anexo PDF',
          onConfirm: async () => {
            collectFormData();
            if (item?.id) {
              await db.deletePdfFile(item.id);
            }
            actaData.anexosPdf.splice(idx, 1);
            window.__antaEditorDirty = true;
            render();
            showToast('Documento anexo eliminado', 'info');
          }
        });
      };
    });

    // Cancel Button
    container.querySelector('#btn-cancel').onclick = () => {
      router.navigate('expediente', { id: actaData.obraId, tab: isReunion ? 'reuniones' : 'actas' });
    };

    // Preview Button
    const btnPreview = container.querySelector('#btn-preview');
    if (btnPreview) {
      btnPreview.onclick = () => {
        const data = collectFormData();
        if (isReunion) db.saveReunion(data);
        else db.saveActa(data);
        router.navigate(isReunion ? 'reunion-print' : 'acta-print', { id: data.id });
      };
    }

    // Direct DOCX Export Button in Editor
    const btnDocx = container.querySelector('#btn-export-docx-editor');
    if (btnDocx) {
      btnDocx.onclick = async () => {
        const data = collectFormData();
        if (isReunion) db.saveReunion(data);
        else db.saveActa(data);
        const origHTML = btnDocx.innerHTML;
        try {
          btnDocx.disabled = true;
          btnDocx.innerHTML = `<span>Generando Word...</span>`;
          showToast('Generando documento Word con plantilla oficial...', 'info');
          const { exportActaToDocx } = await import('../exportDocx.js');
          const fname = await exportActaToDocx(data);
          showToast(`Documento ${fname} descargado con éxito`, 'success');
        } catch (err) {
          console.error(err);
          showToast('Error al exportar a Word', 'error');
        } finally {
          btnDocx.disabled = false;
          btnDocx.innerHTML = origHTML;
        }
      };
    }

    // Direct PDF Export Button in Editor
    const btnPdf = container.querySelector('#btn-export-pdf-editor');
    if (btnPdf) {
      btnPdf.onclick = async () => {
        const data = collectFormData();
        if (isReunion) db.saveReunion(data);
        else db.saveActa(data);
        const origHTML = btnPdf.innerHTML;
        try {
          btnPdf.disabled = true;
          btnPdf.innerHTML = `<span>Generando PDF...</span>`;
          showToast('Generando PDF oficial mediante Word...', 'info');
          const { exportActaToPdf } = await import('../exportDocx.js');
          const fname = await exportActaToPdf(data);
          showToast(`Documento PDF ${fname} generado con éxito`, 'success');
        } catch (err) {
          console.error(err);
          showToast('Error al exportar PDF con Word', 'error');
        } finally {
          btnPdf.disabled = false;
          btnPdf.innerHTML = origHTML;
        }
      };
    }

    // Función común de validación y guardado (con opción de permanecer abierto o volver al listado)
    const handleSaveActa = (returnToList = false) => {
      const data = collectFormData();

      if (!data.numero || isNaN(data.numero)) {
        showToast(isReunion ? 'Debe indicar un número de reunión semanal válido' : 'Debe indicar un número de visita de obra válido', 'error');
        return;
      }
      if (!data.fecha) {
        showToast(isReunion ? 'Debe indicar a data da reunión semanal' : 'Debe indicar a data da visita de obra', 'error');
        return;
      }

      modal.confirmSave({
        title: isReunion ? 'Confirmar Guardado de Reunión Semanal' : 'Confirmar Guardado de Visita de Obra',
        message: `¿Desea guardar los cambios en ${isReunion ? 'la Reunión' : 'el Acta'} nº ${data.numero} (${formatDate(data.fecha)})?`,
        details: `Se actualizarán ${data.asistentes.length} asistentes, ${data.apartados ? data.apartados.length : 0} apartados con ${(data.apartados || []).reduce((acc, a) => acc + (a.secciones || []).length, 0)} sección(es), y ${(data.fotos || []).length} fotografías.`,
        confirmText: returnToList ? 'Confirmar, Guardar y Volver' : 'Confirmar y Guardar',
        onConfirm: () => {
          const res = isReunion ? db.saveReunion(data) : db.saveActa(data);
          if (res === false) {
            showToast('Error al guardar: el almacenamiento local no pudo persistir los datos', 'error');
            return;
          }
          window.__antaEditorDirty = false;
          showToast(`${isReunion ? 'Reunión semanal' : 'Visita de Obra'} nº ${data.numero} guardada con éxito`, 'success');

          if (returnToList) {
            router.navigate('expediente', { id: data.obraId, tab: isReunion ? 'reuniones' : 'actas' });
          } else {
            isEditing = true;
            if (res && res.id) {
              actaData.id = res.id;
              const routeName = isReunion ? 'reunion-editor' : 'acta-editor';
              const newParams = { ...params, id: res.id };
              if (router && typeof router.serializeRouteToHash === 'function') {
                const targetHash = router.serializeRouteToHash(routeName, newParams);
                window.history.replaceState({ route: routeName, params: newParams }, '', targetHash);
                router.currentParams = newParams;
              }
            }
            const scrollPos = window.scrollY;
            render();
            window.scrollTo(0, scrollPos);
          }
        }
      });
    };

    // Asistente IA (Voz e Documentos)
    const handleAiActa = () => {
      collectFormData();
      openAiAssistantModal({
        documentType: isReunion ? 'reunion' : 'acta',
        currentData: actaData,
        onApply: (extracted) => {
          if (!Array.isArray(actaData.apartados)) actaData.apartados = [];

          // Modo 1: Aplicación como Texto Directo (dictado íntegro sin despiezar)
          if (extracted && extracted.isRawTextMode && extracted.rawFullText) {
            const paragraphs = extracted.rawFullText
              .split(/\n\s*\n/)
              .map(p => p.trim())
              .filter(Boolean)
              .map(p => `<p>${escapeHtml(p)}</p>`)
              .join('');

            const targetTitle = isReunion ? 'NOTAS E TEMAS TRATADOS NA REUNIÓN' : 'NOTAS E DICTADO DA VISITA';
            let targetAp = actaData.apartados.find(a => cleanNumberPrefix(a.titulo || '').toLowerCase() === cleanNumberPrefix(targetTitle).toLowerCase());

            const newSec = {
              id: `sec-${Date.now()}-raw`,
              titulo: 'Texto dictado e notas xerais',
              texto: paragraphs,
              contenido: paragraphs
            };

            if (targetAp) {
              if (!Array.isArray(targetAp.secciones)) targetAp.secciones = [];
              // Purgar seccións baleiras
              targetAp.secciones = targetAp.secciones.filter(s => Boolean((s.titulo || '').trim()) || Boolean((s.texto || s.contenido || '').trim()));
              targetAp.secciones.push(newSec);
            } else {
              // Se só hai apartados completamente baleiros, reutilizamos o primeiro
              const firstEmpty = actaData.apartados.length === 1 && (!actaData.apartados[0].secciones || actaData.apartados[0].secciones.length === 0 || actaData.apartados[0].secciones.every(s => !Boolean((s.titulo || '').trim()) && !Boolean((s.texto || s.contenido || '').trim())));
              if (firstEmpty) {
                actaData.apartados[0].titulo = targetTitle;
                actaData.apartados[0].secciones = [newSec];
              } else {
                actaData.apartados.push({
                  id: `ap-${Date.now()}-raw`,
                  titulo: targetTitle,
                  secciones: [newSec]
                });
              }
            }

            if (isReunion) {
              db.saveReunion(actaData);
            } else {
              db.saveActa(actaData);
            }
            window.__antaEditorDirty = true;
            showToast('📄 Texto directo incorporado ao documento con éxito', 'success');
            render();
            return;
          }

          // Modo 2: Estruturado (Apartados e Seccións)
          // Purgar apartados preexistentes que estean completamente baleiros
          actaData.apartados = actaData.apartados.filter(ap => {
            const hasCustomTitle = Boolean((cleanNumberPrefix(ap.titulo || '')).trim());
            const hasContent = (ap.secciones || []).some(s => Boolean((s.titulo || '').trim()) || Boolean((s.texto || s.contenido || '').trim()));
            return hasCustomTitle && hasContent;
          });

          const extractShortTitle = (text) => {
            if (!text) return 'Observacións';
            const clean = text.replace(/^[0-9]+[._\s-]+/, '').trim();
            const colonMatch = clean.match(/^([^:\n]{3,40}):/);
            if (colonMatch) return colonMatch[1].trim().replace(/[,.:;]+$/, '');
            const dashMatch = clean.match(/^([^\n-]{3,35})\s+-/);
            if (dashMatch) return dashMatch[1].trim().replace(/[,.:;]+$/, '');
            const words = clean.split(/\s+/).filter(Boolean);
            let firstWords = words.slice(0, Math.min(5, words.length)).join(' ');
            if (firstWords.length > 35) firstWords = firstWords.slice(0, 35).replace(/\s+\S*$/, '');
            return firstWords.trim().replace(/[,.:;]+$/, '') || 'Observacións';
          };

          const parseSeccion = (s, sIdx) => {
            let secTitle = '';
            let secText = '';

            if (typeof s === 'object' && s !== null) {
              secTitle = (s.titulo || s.title || '').trim();
              secText = (s.texto || s.contenido || s.content || '').trim();

              // Se o título ten máis de 38 caracteres ou non hai texto explicativo, extraemos título curto e pasamos o texto a contido
              if (secTitle.length > 38 && !secText) {
                secText = secTitle;
                secTitle = extractShortTitle(secTitle);
              } else if (secTitle.length > 42) {
                if (!secText) secText = secTitle;
                secTitle = extractShortTitle(secTitle);
              }
            } else if (typeof s === 'string') {
              const str = s.trim();
              const colonMatch = str.match(/^([^:\n]{3,45}):\s*(.+)$/s);
              const dashMatch = !colonMatch ? str.match(/^([^\n-]{3,40})\s+-\s+(.+)$/s) : null;

              if (colonMatch) {
                secTitle = colonMatch[1].trim();
                secText = colonMatch[2].trim();
              } else if (dashMatch) {
                secTitle = dashMatch[1].trim();
                secText = dashMatch[2].trim();
              } else {
                secTitle = extractShortTitle(str);
                secText = str;
              }
            }

            if (!secTitle) secTitle = `Tema ${sIdx + 1}`;
            if (!secText) secText = typeof s === 'string' ? s : secTitle;

            const formattedHtml = secText.includes('<p>') ? secText : `<p>${secText}</p>`;

            return {
              id: `sec-${Date.now()}-${Math.random().toString(36).substr(2, 4)}-${sIdx}`,
              titulo: cleanNumberPrefix(secTitle),
              texto: formattedHtml,
              contenido: formattedHtml
            };
          };

          // 1. Apartados e seccións temáticas
          if (Array.isArray(extracted.apartados) && extracted.apartados.length > 0) {
            extracted.apartados.forEach((ap, idx) => {
              const rawSecs = Array.isArray(ap.secciones) && ap.secciones.length > 0
                ? ap.secciones
                : (Array.isArray(ap.puntos) ? ap.puntos : [ap.puntos || '']);

              const secciones = rawSecs.map((s, sIdx) => parseSeccion(s, sIdx));
              const apTitle = (ap.titulo || (isReunion ? 'CUESTIÓNS TRATADAS NA REUNIÓN' : 'CUESTIÓNS TRATADAS NA VISITA')).trim();

              // Se xa existe un apartado co mesmo título, engadimos as seccións purgadas; se non, creamos un novo
              const existingAp = actaData.apartados.find(a => cleanNumberPrefix(a.titulo || '').trim().toLowerCase() === cleanNumberPrefix(apTitle).trim().toLowerCase());
              if (existingAp) {
                if (!Array.isArray(existingAp.secciones)) existingAp.secciones = [];
                // Purgar seccións baleiras dummy
                existingAp.secciones = existingAp.secciones.filter(s => Boolean((s.titulo || '').trim()) || Boolean((s.texto || s.contenido || '').trim()));
                existingAp.secciones.push(...secciones);
              } else {
                actaData.apartados.push({
                  id: `ap-${Date.now()}-${idx}`,
                  titulo: apTitle,
                  secciones
                });
              }
            });
          } else if (extracted.resumo) {
            actaData.apartados.push({
              id: `ap-${Date.now()}-resumo`,
              titulo: isReunion ? 'RESUMO DA REUNIÓN E TEMAS TRATADOS' : 'RESUMO DA VISITA DE OBRA',
              secciones: [{
                id: `sec-${Date.now()}-resumo-1`,
                titulo: 'Resumo dos traballos e incidencias',
                texto: `<p>${extracted.resumo}</p>`,
                contenido: `<p>${extracted.resumo}</p>`
              }]
            });
          }

          // 2. Acordos e instrucións adoptadas
          if (Array.isArray(extracted.acuerdos) && extracted.acuerdos.length > 0) {
            const acuerdoSecs = extracted.acuerdos.map((ac, aIdx) => parseSeccion(ac, aIdx));
            const acuerdosTitle = isReunion ? 'ACORDOS ADOPTADOS NA REUNIÓN' : 'ORDE E INSTRUCIÓNS DA DIRECCIÓN';
            const existingAcuerdosAp = actaData.apartados.find(a => cleanNumberPrefix(a.titulo || '').trim().toLowerCase() === cleanNumberPrefix(acuerdosTitle).trim().toLowerCase());

            if (existingAcuerdosAp) {
              if (!Array.isArray(existingAcuerdosAp.secciones)) existingAcuerdosAp.secciones = [];
              existingAcuerdosAp.secciones = existingAcuerdosAp.secciones.filter(s => Boolean((s.titulo || '').trim()) || Boolean((s.texto || s.contenido || '').trim()));
              existingAcuerdosAp.secciones.push(...acuerdoSecs);
            } else {
              actaData.apartados.push({
                id: `ap-${Date.now()}-acuerdos`,
                titulo: acuerdosTitle,
                secciones: acuerdoSecs
              });
            }
          }

          // 3. Asistentes mencionados
          if (Array.isArray(extracted.asistentes) && extracted.asistentes.length > 0) {
            if (!Array.isArray(actaData.asistentes)) actaData.asistentes = [];
            extracted.asistentes.forEach(asistName => {
              const cleanName = typeof asistName === 'string' ? asistName.trim() : '';
              if (!cleanName) return;
              const already = actaData.asistentes.some(a => (a.nombre || '').toLowerCase() === cleanName.toLowerCase());
              if (!already) {
                actaData.asistentes.push({
                  id: `asist-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
                  nombre: cleanName,
                  cargo: 'Asistente',
                  entidad: '',
                  asistio: true,
                  firma: false
                });
              }
            });
          }

          if (isReunion) {
            db.saveReunion(actaData);
          } else {
            db.saveActa(actaData);
          }
          window.__antaEditorDirty = true;
          showToast('✨ Contido incorporado con éxito polo Asistente IA!', 'success');
          render();
        }
      });
    };

    const btnAiTop = container.querySelector('#btn-ai-acta-top');
    if (btnAiTop) btnAiTop.onclick = handleAiActa;
    const btnAiBot = container.querySelector('#btn-ai-acta-bot');
    if (btnAiBot) btnAiBot.onclick = handleAiActa;

    // Botón Guardar inferior
    const btnSaveOnlyBottom = container.querySelector('#btn-save-acta-bottom');
    if (btnSaveOnlyBottom) {
      btnSaveOnlyBottom.onclick = (e) => {
        e.preventDefault();
        handleSaveActa(false);
      };
    }
    const btnSaveAndBackBottom = container.querySelector('#btn-save-back-acta-bottom');
    if (btnSaveAndBackBottom) {
      btnSaveAndBackBottom.onclick = (e) => {
        e.preventDefault();
        handleSaveActa(true);
      };
    }

    // Botón Guardar (permanece abierto)
    const btnSaveOnly = container.querySelector('#btn-save-acta');
    if (btnSaveOnly) {
      btnSaveOnly.onclick = () => handleSaveActa(false);
    }

    // Botón Guardar y volver (vuelve al listado)
    const btnSaveAndBack = container.querySelector('#btn-save-back-acta');
    if (btnSaveAndBack) {
      btnSaveAndBack.onclick = () => handleSaveActa(true);
    }

    // Rexistro global para gardar dende a navegación se hai cambios pendentes
    window.__antaSaveCurrentEditor = async () => {
      const data = collectFormData();
      if (!data.numero || isNaN(data.numero)) data.numero = 1;
      if (!data.fecha) data.fecha = new Date().toISOString().split('T')[0];
      const res = isReunion ? db.saveReunion(data) : db.saveActa(data);
      if (res === false) return false;
      window.__antaEditorDirty = false;
      showToast(`${isReunion ? 'Reunión semanal' : 'Visita de Obra'} nº ${data.numero} gardada con éxito`, 'success');
      return true;
    };

    // Monitorización de cambios no documento para activar o aviso de perda de datos
    container.oninput = () => {
      window.__antaEditorDirty = true;
    };
    container.onchange = () => {
      window.__antaEditorDirty = true;
    };
  }

  // Initial render
  render();
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const parts = dateStr.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return dateStr;
  } catch {
    return dateStr;
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function cleanNumberPrefix(str) {
  if (!str) return '';
  return String(str).replace(/^\d+(\.\d+)*[_.\s]+/, '').trim() || str;
}

function formatContentForEditor(content) {
  if (!content) return '';
  if (/<[a-z][\s\S]*>/i.test(content)) {
    return content;
  }
  return content.split('\n').filter(Boolean).map(line => `<p>${escapeHtml(line)}</p>`).join('');
}

function cleanWordHtml(html) {
  if (!html) return '';
  let clean = html.replace(/<!--[\s\S]*?-->/gi, '');
  clean = clean.replace(/<xml[\s\S]*?<\/xml>/gi, '');
  clean = clean.replace(/<style[\s\S]*?<\/style>/gi, '');
  clean = clean.replace(/<meta[\s\S]*?>/gi, '');
  clean = clean.replace(/<link[\s\S]*?>/gi, '');

  const temp = document.createElement('div');
  temp.innerHTML = clean;

  function cleanNode(node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.className) {
        node.className = node.className.replace(/\bMso\w+\b/g, '').trim();
        if (!node.className) node.removeAttribute('class');
      }
      const style = node.getAttribute('style');
      if (style) {
        const kept = [];
        const colorMatch = style.match(/color\s*:\s*([^;]+)/i);
        if (colorMatch && !colorMatch[1].includes('windowtext')) {
          kept.push(`color: ${colorMatch[1].trim()}`);
        }
        if (/font-weight\s*:\s*(bold|[7-9]00)/i.test(style)) {
          kept.push('font-weight: bold');
        }
        if (/font-style\s*:\s*italic/i.test(style)) {
          kept.push('font-style: italic');
        }
        if (/text-decoration\s*:\s*underline/i.test(style)) {
          kept.push('text-decoration: underline');
        }
        if (kept.length > 0) {
          node.setAttribute('style', kept.join('; '));
        } else {
          node.removeAttribute('style');
        }
      }
      if (node.tagName.toLowerCase().includes(':')) {
        const parent = node.parentNode;
        while (node.firstChild) {
          parent.insertBefore(node.firstChild, node);
        }
        parent.removeChild(node);
        return;
      }
      Array.from(node.childNodes).forEach(cleanNode);
    }
  }

  Array.from(temp.childNodes).forEach(cleanNode);
  return temp.innerHTML;
}

function compressPastedImage(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 800;
        let width = img.width;
        let height = img.height;
        if (width > MAX_WIDTH) {
          height = Math.round((height * MAX_WIDTH) / width);
          width = MAX_WIDTH;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => resolve(e.target.result);
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

export function generateDefaultFirmas(asistentes = []) {
  if (!asistentes || !asistentes.length) {
    return [
      { cargo: 'DO', texto: 'Rosa Vilas Romalde / Sergio Beceiro Lodeiro (Dirección de Obra)' },
      { cargo: 'DE', texto: '— (Dirección de Ejecución)' }
    ];
  }
  const defaultSigners = asistentes.filter(a => isDefaultSignerRole(a.cargo, a.entidad));
  const targetList = defaultSigners.length > 0 ? defaultSigners : asistentes;
  return targetList.map(a => ({
    asistenteId: a.id,
    cargo: a.cargo || 'Dirección Facultativa',
    nombre: a.nombre,
    texto: `Fdo. ${a.nombre || ''} (${a.cargo || ''})`
  }));
}

function formatFileSize(bytes) {
  if (!bytes || isNaN(bytes)) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIdx = 0;
  while (size >= 1024 && unitIdx < units.length - 1) {
    size /= 1024;
    unitIdx++;
  }
  return `${size.toFixed(unitIdx > 0 ? 1 : 0)} ${units[unitIdx]}`;
}

function cleanPastedPlainText(text) {
  if (!text) return '';
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawParagraphs = normalized.split(/\n\s*\n/);
  const resultParts = [];

  for (const para of rawParagraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    const lines = trimmed.split('\n').map(l => l.trim()).filter(Boolean);
    const isBulletList = lines.every(l => /^[•\-\*]\s+/.test(l));
    const isNumberedList = lines.every(l => /^\d+[\.\)]\s+/.test(l));

    if (isBulletList) {
      const items = lines.map(l => `<li>${escapeHtml(l.replace(/^[•\-\*]\s+/, '').replace(/\s+/g, ' '))}</li>`).join('');
      resultParts.push(`<ul style="text-align: left; margin: 0.5rem 0 0.5rem 1.5rem;">${items}</ul>`);
    } else if (isNumberedList) {
      const items = lines.map(l => `<li>${escapeHtml(l.replace(/^\d+[\.\)]\s+/, '').replace(/\s+/g, ' '))}</li>`).join('');
      resultParts.push(`<ol style="text-align: left; margin: 0.5rem 0 0.5rem 1.5rem;">${items}</ol>`);
    } else {
      // Normal paragraph: unwrap PDF single newlines and collapse multiple spaces/tabs
      const unwrapped = lines.join(' ').replace(/[\t ]+/g, ' ');
      resultParts.push(`<p>${escapeHtml(unwrapped)}</p>`);
    }
  }

  return resultParts.join('');
}

