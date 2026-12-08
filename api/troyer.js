// Kamptrøyer – Andebu Fotball.
// Lagres i Upstash Redis (samme database som banekalenderen).
// Innlogging: UTSTYR_PASSORD (utstyrsleder) eller ADMIN_PASSORD (styret) i Vercel.
// E-post: RESEND_API_KEY i Vercel sender varsel til UTSTYR_EPOST (standard utstyr@andebufotball.no).
//
// POST /api/troyer {handling:...}
//   Alle:      'sak'  (levere tilbake / ny størrelse / trenger trøye)
//   Innlogget: 'sjekk', 'admin', 'sak-status', 'lager-juster', 'lager-sett',
//              'reg-lagre', 'reg-retur', 'reg-slett'

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const EPOST_TIL = process.env.UTSTYR_EPOST || 'utstyr@andebufotball.no';
const K = { saker: 'troyer:saker', lager: 'troyer:lager', reg: 'troyer:register', logg: 'troyer:logg' };
const STORRELSER = ['116', '128', '140', '152', '164', 'XS', 'S', 'M', 'L', 'XL', 'XXL'];
const TYPER = { retur: 'Levere tilbake', bytte: 'Ny størrelse', ny: 'Trenger trøye' };
const lk = (drakt, s) => drakt === 'keeper' ? 'K:' + s : s; // keeperdrakter har eget lager
const draktType = v => v === 'keeper' ? 'keeper' : 'utespiller';

async function db(kommando) {
  if (!DB_URL || !DB_TOKEN) throw new Error('Databasen er ikke koblet til ennå (Vercel → Storage).');
  const r = await fetch(DB_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(kommando),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const hent = async (k, tom = []) => { try { const v = await db(['GET', k]); return v ? JSON.parse(v) : tom; } catch { return tom; } };
const lagre = (k, v) => db(['SET', k, JSON.stringify(v)]);
const tekst = (v, max) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);
const nyId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const str = v => STORRELSER.includes(String(v)) ? String(v) : '';
const idag = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Oslo' })).toISOString().slice(0, 10);
const likt = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const navnListe = s => String(s || '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);

async function sendEpost(emne, linjer, svarTil) {
  const tekst = linjer.filter(Boolean).join('\n') + '\n\nBehandle saken: logg inn i utstyrsappen (🔒 nederst på siden).';
  // 1) Via hjemmesiden (WordPress-utvidelsen «Andebu Varsel»)
  if (process.env.WP_VARSEL_URL && process.env.WP_VARSEL_NOKKEL) {
    try {
      const r = await fetch(process.env.WP_VARSEL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Andebu-Nokkel': process.env.WP_VARSEL_NOKKEL },
        body: JSON.stringify({ emne, tekst, svarTil: svarTil || '' }),
      });
      if (r.ok) return true;
    } catch {}
  }
  // 2) Alternativt via Resend
  const nokkel = process.env.RESEND_API_KEY;
  if (!nokkel) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + nokkel, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EPOST_FRA || 'Andebu Fotball Utstyr <onboarding@resend.dev>',
        to: [EPOST_TIL], subject: emne, text: tekst,
        ...(svarTil && /@/.test(svarTil) ? { reply_to: svarTil } : {}),
      }),
    });
    return r.ok;
  } catch { return false; }
}

const teller = new Map();
function forMange(ip, hva, maks, minutter) {
  const n = Date.now(), key = ip + hva;
  const liste = (teller.get(key) || []).filter(t => n - t < minutter * 60000);
  if (liste.length >= maks) return true;
  liste.push(n); teller.set(key, liste);
  return false;
}

// ---------- Lager, register og logg ----------
function justerLager(lager, s, endring) { if (s) lager[s] = Math.max(0, (lager[s] || 0) + endring); }
function loggfor(logg, hva, hvem, lag) { logg.unshift({ tid: new Date().toISOString(), hva, hvem: hvem || '', lag: lag || '' }); }

// Utfør en sak: juster lager og register, og husk endringene så de kan angres
function utforSak(d, lager, reg) {
  const n = d.antall || 1, navn = navnListe(d.spiller), dag = idag();
  const e = { lager: [], lagt: [], fjernet: [], endret: [] };
  const lagerEndring = (s, x) => { if (s) { const k = lk(d.drakt, s); justerLager(lager, k, x); e.lager.push([k, x]); } };
  if (d.type === 'ny') {
    lagerEndring(d.onsket, -n);
    for (let i = 0; i < n; i++) {
      const r = { id: nyId(), lag: d.lag, spiller: navn[i] || '', nummer: n === 1 ? d.nummer : '', str: d.onsket, drakt: draktType(d.drakt), utlevert: dag };
      reg.push(r); e.lagt.push(r.id);
    }
  } else if (d.type === 'bytte') {
    lagerEndring(d.naa, n); lagerEndring(d.onsket, -n);
    for (let i = 0; i < n; i++) {
      const nv = navn[i] || '';
      const r = reg.find(x => likt(x.lag, d.lag) && draktType(x.drakt) === draktType(d.drakt) && ((nv && likt(x.spiller, nv)) || (n === 1 && d.nummer && x.nummer === d.nummer)));
      if (r) { e.endret.push({ id: r.id, str: r.str, utlevert: r.utlevert }); r.str = d.onsket; r.utlevert = dag; }
      else { const ny = { id: nyId(), lag: d.lag, spiller: nv, nummer: n === 1 ? d.nummer : '', str: d.onsket, drakt: draktType(d.drakt), utlevert: dag }; reg.push(ny); e.lagt.push(ny.id); }
    }
  } else { // retur
    lagerEndring(d.naa, n);
    for (let i = 0; i < n; i++) {
      const nv = navn[i] || '';
      const idx = reg.findIndex(x => likt(x.lag, d.lag) && draktType(x.drakt) === draktType(d.drakt) && ((nv && likt(x.spiller, nv)) || (n === 1 && d.nummer && x.nummer === d.nummer)));
      if (idx >= 0) e.fjernet.push(reg.splice(idx, 1)[0]);
    }
  }
  return e;
}
function angreSak(e, lager, reg) {
  (e.lager || []).forEach(([s, x]) => justerLager(lager, s, -x));
  (e.lagt || []).forEach(id => { const i = reg.findIndex(x => x.id === id); if (i >= 0) reg.splice(i, 1); });
  (e.endret || []).forEach(({ id, str: s, utlevert }) => { const r = reg.find(x => x.id === id); if (r) { r.str = s; r.utlevert = utlevert; } });
  (e.fjernet || []).forEach(r => reg.push(r));
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, melding: 'Ikke tillatt.' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0] || 'ukjent';
    if (b.nettsted) return res.status(200).json({ ok: true }); // felle for spam-roboter

    // ---------- For alle: send inn sak ----------
    if (b.handling === 'sak') {
      if (forMange(ip, 'sak', 10, 60)) throw new Error('For mange innsendinger. Prøv igjen senere.');
      const type = TYPER[b.type] ? b.type : null;
      if (!type) throw new Error('Velg hva det gjelder.');
      const d = { id: nyId(), type, drakt: draktType(b.drakt), antall: Math.max(1, Math.min(15, parseInt(b.antall, 10) || 1)),
        spiller: tekst(b.spiller, 300), lag: tekst(b.lag, 80), nummer: tekst(b.nummer, 4), naa: str(b.naa), onsket: str(b.onsket),
        kontakt: tekst(b.kontakt, 80), tlf: tekst(b.tlf, 20), epost: tekst(b.epost, 100), melding: tekst(b.melding, 300),
        status: 'ny', opprettet: new Date().toISOString() };
      if (!d.lag || !d.kontakt || !d.tlf) throw new Error('Fyll ut lag, ditt navn og telefon.');
      if (type !== 'ny' && !d.naa) throw new Error(type === 'retur' ? 'Velg størrelsen på trøya som leveres.' : 'Velg nåværende størrelse.');
      if (type !== 'retur' && !d.onsket) throw new Error('Velg ønsket størrelse.');
      const saker = await hent(K.saker); saker.push(d); await lagre(K.saker, saker.slice(-1000));
      await sendEpost(`${d.drakt === 'keeper' ? 'Keeperdrakt' : 'Kamptrøye'} – ${TYPER[type]}: ${d.antall > 1 ? d.antall + ' trøyer, ' : ''}${d.lag}`, [
        `${TYPER[type]}${d.antall > 1 ? ` – ${d.antall} trøyer` : ''}`, `Drakt: ${d.drakt === 'keeper' ? 'Keeperdrakt' : 'Utespillerdrakt'}`, '',
        `Lag: ${d.lag}`, d.spiller && `Spiller(e): ${d.spiller}`, d.nummer && `Trøyenummer: ${d.nummer}`,
        d.naa && `Nåværende størrelse: ${d.naa}`, d.onsket && `Ønsket størrelse: ${d.onsket}`, '',
        `Trener/lagleder: ${d.kontakt}`, `Telefon: ${d.tlf}`, d.epost && `E-post: ${d.epost}`,
        d.melding && `\nMelding: ${d.melding}`], d.epost);
      return res.status(200).json({ ok: true });
    }

    // ---------- Innlogget ----------
    const gyldige = [process.env.UTSTYR_PASSORD, process.env.ADMIN_PASSORD].filter(Boolean);
    if (!gyldige.length) throw new Error('Passord er ikke satt opp i Vercel (UTSTYR_PASSORD eller ADMIN_PASSORD).');
    if (!gyldige.includes(b.passord)) {
      if (forMange(ip, 'pw', 10, 10)) return res.status(429).json({ ok: false, melding: 'For mange forsøk. Vent 10 minutter.' });
      return res.status(401).json({ ok: false, melding: 'Feil passord.' });
    }
    if (b.handling === 'sjekk') return res.status(200).json({ ok: true });

    const [saker, lager, reg, logg] = await Promise.all([hent(K.saker), hent(K.lager, {}), hent(K.reg), hent(K.logg)]);
    STORRELSER.forEach(s => { if (typeof lager[s] !== 'number') lager[s] = 0; if (typeof lager['K:' + s] !== 'number') lager['K:' + s] = 0; });
    let endret = true;

    if (b.handling === 'sak-status') {
      const d = saker.find(x => x.id === b.id);
      if (!d) throw new Error('Fant ikke saken.');
      if (!['ordnet', 'avvist', 'ny'].includes(b.status)) throw new Error('Ugyldig status.');
      if (b.status === 'ordnet' && d.status !== 'ordnet') {
        d.endringer = utforSak(d, lager, reg);
        const n = d.antall || 1;
        const kd = d.drakt === 'keeper' ? 'keeperdrakt' : 'trøye';
        loggfor(logg, d.type === 'retur' ? `Mottatt ${n} ${kd}(r) str. ${d.naa}` : d.type === 'bytte' ? `Byttet ${n} ${kd}(r) ${d.naa} → ${d.onsket}` : `Utlevert ${n} ${kd}(r) str. ${d.onsket}`, d.spiller || d.kontakt, d.lag);
      } else if (d.status === 'ordnet' && b.status !== 'ordnet') {
        angreSak(d.endringer || {}, lager, reg); d.endringer = null;
        loggfor(logg, `Angret: ${TYPER[d.type]}`, d.spiller || d.kontakt, d.lag);
      }
      d.status = b.status; d.endret = new Date().toISOString();
    } else if (b.handling === 'tom-logg') {
      logg.length = 0;
    } else if (b.handling === 'sak-slett') {
      const ider = new Set((Array.isArray(b.ider) ? b.ider : [b.id]).map(String));
      const igjen = saker.filter(x => !ider.has(x.id));
      saker.length = 0; saker.push(...igjen);
    } else if (b.handling === 'lager-juster' || b.handling === 'lager-sett') {
      const s = str(b.str); if (!s) throw new Error('Ugyldig størrelse.');
      const k = lk(draktType(b.drakt), s);
      const ny = b.handling === 'lager-sett' ? Math.max(0, Math.min(9999, parseInt(b.antall, 10) || 0)) : Math.max(0, (lager[k] || 0) + Math.max(-50, Math.min(50, parseInt(b.endring, 10) || 0)));
      loggfor(logg, `${draktType(b.drakt) === 'keeper' ? 'Keeperlager' : 'Lager'} str. ${s}: ${lager[k] || 0} → ${ny}`, 'Utstyrsleder', '');
      lager[k] = ny;
    } else if (b.handling === 'reg-lagre') {
      const r = b.rad || {};
      const rad = { id: tekst(r.id, 40) || nyId(), drakt: draktType(r.drakt), lag: tekst(r.lag, 80), spiller: tekst(r.spiller, 80), nummer: tekst(r.nummer, 4), str: str(r.str), utlevert: r.utlevert && /^\d{4}-\d{2}-\d{2}$/.test(r.utlevert) ? r.utlevert : idag() };
      if (!rad.lag) throw new Error('Velg lag.');
      const finnes = reg.find(x => x.id === rad.id);
      if (finnes) Object.assign(finnes, rad);
      else { reg.push(rad); if (b.trekkFra && rad.str) justerLager(lager, lk(rad.drakt, rad.str), -1); loggfor(logg, `Registrert trøye${rad.nummer ? ' nr. ' + rad.nummer : ''} str. ${rad.str || '?'}`, rad.spiller, rad.lag); }
    } else if (b.handling === 'reg-retur' || b.handling === 'reg-slett') {
      const i = reg.findIndex(x => x.id === b.id);
      if (i < 0) throw new Error('Fant ikke trøya.');
      const [r] = reg.splice(i, 1);
      if (b.handling === 'reg-retur') { justerLager(lager, lk(r.drakt, r.str), 1); loggfor(logg, `Mottatt trøye${r.nummer ? ' nr. ' + r.nummer : ''} str. ${r.str}`, r.spiller, r.lag); }
    } else if (b.handling === 'admin') {
      endret = false;
    } else {
      return res.status(400).json({ ok: false, melding: 'Ukjent handling.' });
    }
    if (endret) await Promise.all([lagre(K.saker, saker), lagre(K.lager, lager), lagre(K.reg, reg), lagre(K.logg, logg.slice(0, 500))]);
    reg.sort((a, c) => a.lag.localeCompare(c.lag, 'no') || (parseInt(a.nummer, 10) || 999) - (parseInt(c.nummer, 10) || 999) || a.spiller.localeCompare(c.spiller, 'no'));
    return res.status(200).json({ ok: true, saker: saker.slice().reverse().map(({ endringer, ...s }) => s), lager, register: reg, logg: logg.slice(0, 150), epost: !!(process.env.RESEND_API_KEY || (process.env.WP_VARSEL_URL && process.env.WP_VARSEL_NOKKEL)) });
  } catch (e) {
    return res.status(400).json({ ok: false, melding: String(e.message || e) });
  }
};
