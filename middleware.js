// /puntitos/<código> — la dirección única de Puntitos: la de los QR, los links y los avisos. Cada teléfono va a su tienda y
// la visita se cuenta por lugar.
//
// Va impresa, así que no se cambia nunca. Lo que sí se puede cambiar es a dónde lleva (por eso 307 y no 301).
// Se cuenta sólo «código + iPhone / Android / otro + día»: ni IP, ni cookies, ni nada que identifique a la persona. La
// cuenta sale de este servidor, no del teléfono, y si falla o tarda no frena a nadie.
// Hay dos que ven la página (puntos/bajar.html) en vez de saltar:
//   · una computadora: ahí están el QR y las dos tiendas;
//   · un teléfono adentro de Instagram, Facebook, TikTok… En el iPhone esos navegadores no le pasan el salto a la App Store
//     y queda una pantalla en blanco: mejor los dos botones. Es la misma página que ve quien revisa un aviso.
// Si esto no corriera, la página hace lo mismo por su cuenta (vercel.json reescribe /puntitos/<código> a /puntos/bajar).
export const config = { runtime: 'nodejs', matcher: '/puntitos/:codigo' };

const APP_STORE = 'https://apps.apple.com/app/id6761696563';
const GOOGLE_PLAY = 'https://play.google.com/store/apps/details?id=com.puntos.app';
const CONTADOR = 'https://southamerica-east1-puntitos-pro.cloudfunctions.net/qrVisita';
// El número de campañas de App Store Connect (pt). Sin él, Apple no anota de dónde vino la descarga. Va también en bajar.html.
const APPLE_PT = '';

// Los que arman la vista previa de un link (WhatsApp, Instagram, iMessage…), los que revisan avisos y los buscadores: ven la
// página y no se cuentan. (Cubot es una marca de teléfonos.)
const ROBOTS = /(?<!cu)bot\b|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-external|facebot|^whatsapp\/|preview|embedly|headless|curl|wget|python|axios|node-fetch|go-http/i;
// Los navegadores de adentro de otra app. La misma regla está en bajar.html.
const ADENTRO = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Barcelona|musical_ly|BytedanceWebview|TikTok|Snapchat|LinkedInApp|; wv\)/i;
const adentro = (ua) => ADENTRO.test(ua) || (/iPhone|iPod|iPad/.test(ua) && !/Safari\//.test(ua));

const seguir = () => new Response(null, { headers: { 'x-middleware-next': '1' } });
const ir = (url) => new Response(null, { status: 307, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

// La tienda, con la marca del lugar: la campaña de Apple y el «referrer» de Google Play.
function tienda(telefono, codigo) {
  const marca = codigo.replace(/[^a-z0-9-]/g, '').slice(0, 30) || 'otro';
  if (telefono === 'iphone') return APP_STORE + (APPLE_PT ? `?pt=${APPLE_PT}&ct=${marca}&mt=8` : '');
  return `${GOOGLE_PLAY}&referrer=${encodeURIComponent(`utm_source=enlace&utm_campaign=${marca}`)}`;
}

function contar(codigo, telefono, contexto) {
  const p = fetch(`${CONTADOR}?c=${encodeURIComponent(codigo)}&t=${telefono}`, { method: 'POST', signal: AbortSignal.timeout(9000) }).then(() => {}, () => {});
  // waitUntil deja terminar la cuenta DESPUÉS de contestar. Si algún día no viniera, se espera un instante y se sigue.
  if (typeof contexto?.waitUntil === 'function') { contexto.waitUntil(p); return null; }
  return Promise.race([p, new Promise((r) => { setTimeout(r, 300); })]);
}

export default async function middleware(request, contexto) {
  try {
    const url = new URL(request.url);
    const codigo = decodeURIComponent(url.pathname.split('/')[2] || '').toLowerCase().slice(0, 32);
    const ua = request.headers.get('user-agent') || '';
    if (!codigo || (request.method !== 'GET' && request.method !== 'HEAD') || ROBOTS.test(ua)) return seguir();
    const telefono = /iPhone|iPod/.test(ua) ? 'iphone' : /Android/i.test(ua) ? 'android' : 'otro';
    const previa = ['sec-purpose', 'purpose', 'x-purpose', 'x-moz'].some((h) => /prefetch|prerender|preview/i.test(request.headers.get(h) || ''));
    // `?v`: la misma persona, que la vio adentro de Instagram y la abrió en su navegador. Ya está contada.
    if (request.method === 'GET' && !previa && !url.searchParams.has('v')) await contar(codigo, telefono, contexto);
    return telefono === 'otro' || adentro(ua) ? seguir() : ir(tienda(telefono, codigo));
  } catch {
    return seguir(); // nunca un error: a lo sumo, la página
  }
}
