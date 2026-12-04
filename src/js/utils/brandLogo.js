/* ==========================================================================
   ANTA OBRA - Seasonal Brand Logo Resolver
   Muestra el logotipo de Navidad desde ahora hasta el 7 de enero de 2027
   (incluido). Desde el 8 de enero de 2027 (00:00 hora local) revierte
   automáticamente al logotipo oficial estándar.
   ========================================================================== */

import defaultLogoImg from '../../../LOGO_200px.png';
import christmasLogoImg from '../../../LOGO_NAVIDAD.png';

export function isChristmasLogoActive(now = new Date()) {
  // 8 de enero de 2027 a las 00:00:00 (hora local) — mes 0 = enero
  const revertDate = new Date(2027, 0, 8, 0, 0, 0, 0);
  return now < revertDate;
}

export function getBrandLogoUrl(now = new Date()) {
  return isChristmasLogoActive(now) ? christmasLogoImg : defaultLogoImg;
}
