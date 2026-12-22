// /puntitos/<código> — el QR único de Puntitos: cada teléfono va directo a su tienda y la visita se cuenta por lugar.
//
// La dirección va impresa, así que no se cambia nunca. Lo que sí se puede cambiar es a dónde lleva (por eso 307 y no 301).
// Se cuenta sólo «código + iPhone / Android / otro + día»: ni IP, ni cookies, ni nada que identifique a la persona. La
// cuenta sale de este servidor, no del teléfono, y si falla o tarda no frena a nadie.
// Una computadora sigue a la página (puntos/bajar.html), que muestra el QR y las dos tiendas. Si esto no corriera, esa
// misma página manda al teléfono a su tienda (vercel.json reescribe /puntitos/<código> a /puntos/bajar).
export const config = { runtime: 'nodejs', matcher: '/puntitos/:codigo' };

const APP_STORE = 'https://apps.apple.com/app/id6761696563';
const GOOGLE_PLAY = 'https://play.google.com/store/apps/details?id=com.puntos.app';
const CONTADOR = 'https://southamerica-east1-puntitos-pro.cloudfunctions.net/qrVisita';

// Los que arman la vista previa de un link (WhatsApp, Instagram, iMessage…) y los buscadores: ven la página y no se cuentan.
const ROBOTS = /bot\b|crawl|spider|slurp|facebookexternalhit|facebot|whatsapp\/|telegram|preview|embed|headless|curl|wget|python|axios|node-fetch|go-http/i;

const seguir = () => new Response(null, { headers: { 'x-middleware-next': '1' } });
const ir = (url) => new Response(null, { status: 307, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

function contar(codigo, telefono, contexto) {
  const p = fetch(`${CONTADOR}?c=${encodeURIComponent(codigo)}&t=${telefono}`, { method: 'POST', signal: AbortSignal.timeout(9000) }).then(() => {}, () => {});
  // waitUntil deja terminar la cuenta DESPUÉS de contestar. Si algún día no viniera, se espera un instante y se sigue.
  if (typeof contexto?.waitUntil === 'function') { contexto.waitUntil(p); return null; }
  return Promise.race([p, new Promise((r) => { setTimeout(r, 300); })]);
}

export default async function middleware(request, contexto) {
  try {
    const codigo = decodeURIComponent(new URL(request.url).pathname.split('/')[2] || '').toLowerCase().slice(0, 32);
    const ua = request.headers.get('user-agent') || '';
    if (!codigo || (request.method !== 'GET' && request.method !== 'HEAD') || ROBOTS.test(ua)) return seguir();
    const telefono = /iPhone|iPod/.test(ua) ? 'iphone' : /Android/i.test(ua) ? 'android' : 'otro';
    const previa = /prefetch|prerender/i.test(`${request.headers.get('sec-purpose') || ''} ${request.headers.get('purpose') || ''}`);
    if (request.method === 'GET' && !previa) await contar(codigo, telefono, contexto);
    if (telefono === 'iphone') return ir(APP_STORE);
    if (telefono === 'android') return ir(`${GOOGLE_PLAY}&referrer=${encodeURIComponent(`utm_source=qr&utm_campaign=${codigo.replace(/[^a-z0-9-]/g, '')}`)}`);
    return seguir();
  } catch {
    return seguir(); // nunca un error: a lo sumo, la página
  }
}
