/* ==========================================================================
   ANTA OBRA - Login View
   Clean, architectural, elegant authentication with official ANTA branding.
   ========================================================================== */

import { auth } from '../auth.js';
import { db } from '../db.js';
import { showToast } from '../modal.js';
import { getBrandLogoUrl, isChristmasLogoActive } from '../utils/brandLogo.js';

function startLoginSnowfall(canvas) {
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let rafId = null;

  const resize = () => {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  resize();

  const flakeCount = Math.min(144, Math.max(72, Math.floor(width / 11)));
  const flakes = Array.from({ length: flakeCount }, (_, i) => {
    const isCrystal = i % 3 === 0;
    return {
      x: Math.random() * width,
      y: Math.random() * height,
      r: isCrystal ? 4.5 + Math.random() * 5.5 : 1.8 + Math.random() * 3.4,
      speedY: isCrystal ? 0.45 + Math.random() * 0.65 : 0.6 + Math.random() * 1.15,
      swayAmp: 0.25 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
      phaseSpeed: 0.008 + Math.random() * 0.016,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.015,
      opacity: isCrystal ? 0.38 + Math.random() * 0.34 : 0.45 + Math.random() * 0.42,
      isCrystal,
      tint: i % 2 === 0 ? '100, 140, 190' : '148, 180, 218'
    };
  });

  const drawCrystal = (f) => {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.angle);
    ctx.strokeStyle = `rgba(${f.tint}, ${f.opacity})`;
    ctx.lineWidth = Math.max(0.85, f.r * 0.13);
    ctx.lineCap = 'round';

    const r = f.r;
    const branchPos = r * 0.58;
    const branchLen = r * 0.32;

    for (let k = 0; k < 6; k++) {
      ctx.rotate(Math.PI / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -r);
      ctx.moveTo(0, -branchPos);
      ctx.lineTo(-branchLen * 0.65, -(branchPos + branchLen * 0.65));
      ctx.moveTo(0, -branchPos);
      ctx.lineTo(branchLen * 0.65, -(branchPos + branchLen * 0.65));
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawSoftFlake = (f) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.95, f.opacity + 0.12)})`;
    ctx.shadowColor = `rgba(${f.tint}, 0.55)`;
    ctx.shadowBlur = 4;
    ctx.fill();
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = `rgba(${f.tint}, ${f.opacity * 0.65})`;
    ctx.stroke();
    ctx.restore();
  };

  const cleanup = () => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    window.removeEventListener('resize', resize);
  };

  const renderFrame = () => {
    if (!document.body.contains(canvas)) {
      cleanup();
      return;
    }

    ctx.clearRect(0, 0, width, height);

    for (const f of flakes) {
      if (!prefersReducedMotion) {
        f.phase += f.phaseSpeed;
        f.y += f.speedY;
        f.x += Math.sin(f.phase) * f.swayAmp;
        f.angle += f.spin;

        if (f.y - f.r > height + 10) {
          f.y = -f.r - 10;
          f.x = Math.random() * width;
        }
        if (f.x > width + 20) f.x = -20;
        if (f.x < -20) f.x = width + 20;
      }

      if (f.isCrystal) {
        drawCrystal(f);
      } else {
        drawSoftFlake(f);
      }
    }

    if (!prefersReducedMotion) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  window.addEventListener('resize', resize);
  renderFrame();
}

export function renderLogin(container, router) {
  const christmasActive = isChristmasLogoActive();
  const bgStyle = christmasActive
    ? 'radial-gradient(circle at 50% 20%, #f8fbff 0%, #e7f0fa 55%, #d6e4f4 100%)'
    : 'radial-gradient(circle at 50% 25%, #ffffff 0%, #f1f5f9 60%, #e2e8f0 100%)';

  container.innerHTML = `
    <div style="position: relative; min-height: 100vh; width: 100%; flex: 1; display: flex; align-items: center; justify-content: center; background: ${bgStyle}; padding: 1.5rem; overflow: hidden;">
      ${christmasActive ? `<canvas id="login-snow-canvas" aria-hidden="true" style="position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 10;"></canvas>` : ''}
      <div class="card" style="position: relative; z-index: 2; width: 100%; max-width: 440px; background: #ffffff; border-radius: 16px; box-shadow: 0 20px 45px -12px rgba(15, 23, 42, 0.1), 0 0 1px 1px rgba(0, 0, 0, 0.04); border: 1px solid #e2e8f0; overflow: hidden; margin: auto;">
        
        <!-- Header Branding (Captura 2) -->
        <div style="padding: 2.75rem 2rem 1.75rem; display: flex; flex-direction: column; align-items: center; text-align: center; border-bottom: 1px solid #f1f5f9; background: #ffffff;">
          <div style="margin-bottom: 0.75rem;">
            <img src="${getBrandLogoUrl()}" alt="ANTA Arquitectos" style="width: 215px; max-width: 100%; height: auto; display: block;" />
          </div>
          <div style="background-color: #1e293b; color: #ffffff; border-radius: 6px; text-align: center; padding: 5px 22px; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2); line-height: 1.2; user-select: none;">
            SEGUIMIENTO DE OBRA
          </div>
          <p style="font-size: 0.83rem; color: #64748b; margin-top: 1.1rem; margin-bottom: 0; line-height: 1.45;">
            Plataforma de Dirección de Obra, Actas e Informes
          </p>
        </div>

        <!-- Login Form -->
        <div class="card-body" style="padding: 2rem;">
          <form id="login-form">
            <div class="form-group" style="margin-bottom: 1.25rem;">
              <label class="form-label required" for="login-username" style="font-weight: 600; font-size: 0.875rem; color: #334155; margin-bottom: 0.4rem; display: block;">Usuario</label>
              <div style="position: relative;">
                <input 
                  type="text" 
                  id="login-username" 
                  class="form-control" 
                  placeholder="Nome de usuario" 
                  required 
                  autocomplete="username"
                  style="padding-left: 2.6rem; height: 44px; border-radius: 8px; border: 1px solid #cbd5e1; font-size: 0.92rem; width: 100%;"
                />
                <div style="position: absolute; left: 0.85rem; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; display: flex; align-items: center;">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                </div>
              </div>
            </div>

            <div class="form-group" style="margin-bottom: 1.5rem;">
              <label class="form-label required" for="login-password" style="font-weight: 600; font-size: 0.875rem; color: #334155; margin-bottom: 0.4rem; display: block;">Contrasinal</label>
              <div style="position: relative;">
                <input 
                  type="password" 
                  id="login-password" 
                  class="form-control" 
                  placeholder="••••••••" 
                  required 
                  autocomplete="current-password"
                  style="padding-left: 2.6rem; padding-right: 2.6rem; height: 44px; border-radius: 8px; border: 1px solid #cbd5e1; font-size: 0.92rem; width: 100%;"
                />
                <div style="position: absolute; left: 0.85rem; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; display: flex; align-items: center;">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                </div>
                <button type="button" id="toggle-pwd" style="position: absolute; right: 0.75rem; top: 50%; transform: translateY(-50%); color: #94a3b8; padding: 0.3rem; border: none; background: transparent; cursor: pointer; display: flex; align-items: center;">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                </button>
              </div>
            </div>

            <div id="login-error" style="display: none; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 0.75rem 1rem; border-radius: 8px; font-size: 0.84rem; margin-bottom: 1.25rem;">
            </div>

            <button type="submit" class="btn btn-primary" style="width: 100%; height: 46px; font-size: 0.95rem; font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 0.6rem; border-radius: 8px; background: linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%); box-shadow: 0 4px 12px rgba(37, 99, 235, 0.25); border: none; color: white;">
              <span>Iniciar Sesión</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
            </button>
          </form>
        </div>

        <div class="card-footer" style="justify-content: center; font-size: 0.78rem; color: #94a3b8; background: #f8fafc; border-top: 1px solid #f1f5f9; padding: 1rem 1.5rem; text-align: center;">
          ANTA OBRA • Sistema de Dirección de Obra e Control de Calidade
        </div>

      </div>
    </div>
  `;

  // Start seasonal snowfall animation until Jan 7, 2027 (inclusive)
  if (christmasActive) {
    const snowCanvas = container.querySelector('#login-snow-canvas');
    if (snowCanvas) startLoginSnowfall(snowCanvas);
  }

  // Password toggle
  const pwdInput = container.querySelector('#login-password');
  const toggleBtn = container.querySelector('#toggle-pwd');
  toggleBtn.onclick = () => {
    const isPwd = pwdInput.type === 'password';
    pwdInput.type = isPwd ? 'text' : 'password';
  };

  // Form Submit
  const form = container.querySelector('#login-form');
  const errDiv = container.querySelector('#login-error');

  form.onsubmit = async (e) => {
    e.preventDefault();
    const user = container.querySelector('#login-username').value;
    const pass = container.querySelector('#login-password').value;

    const submitBtn = container.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await auth.login(user, pass);
      if (res.success) {
        showToast(`Benvido/a, ${res.user.name}`, 'success');
        router.navigate('dashboard');
      } else {
        errDiv.textContent = res.message;
        errDiv.style.display = 'block';
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  };
}
