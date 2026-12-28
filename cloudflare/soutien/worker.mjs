// Les champs nom, adresse, email et montant de Ko-fi ne sont jamais enregistrés.
const respond = (status, data) => new Response(data ? JSON.stringify(data) : null, {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
})

export function aliasOf(event) {
  if (event.is_public !== true || !['Donation', 'Subscription'].includes(event.type)) return
  if (typeof event.message !== 'string' || event.message.length > 200) return
  const match = /^J['’]autorise BIMaestro à afficher mon pseudo : ([\p{L}\d][\p{L}\d _-]{1,23})$/iu.exec(event.message.normalize('NFC').trim())
  return match?.[1].trimEnd()
}

async function notify(request, env) {
  if (request.method !== 'POST') return respond(405)
  if (!env.KOFI_TOKEN || !env.DB) return respond(503)
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') return respond(415)
  const length = Number(request.headers.get('content-length'))
  if (!length || length > 32768) return respond(413)
  let event
  try {
    event = JSON.parse(new URLSearchParams(await request.text()).get('data'))
  } catch { return respond(400) }
  if (event?.verification_token !== env.KOFI_TOKEN) return respond(403)
  const alias = aliasOf(event)
  if (alias && alias.length >= 2) {
    // Une ligne par pseudo. Une nouvelle livraison ne réactive jamais un retrait.
    await env.DB.prepare('INSERT OR IGNORE INTO credits (key, alias) VALUES (?, ?)')
      .bind(alias.toLowerCase(), alias).run()
  }
  return respond(200)
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    try {
      if (path === '/api/kofi') return await notify(request, env)
      if (path === '/api/soutiens') {
        if (request.method !== 'GET') return respond(405)
        if (!env.DB) return respond(503)
        const { results } = await env.DB.prepare('SELECT alias FROM credits WHERE visible = 1 ORDER BY key').all()
        return respond(200, { aliases: results.map(row => row.alias) })
      }
      return env.ASSETS.fetch(request)
    } catch { return respond(503) }
  }
}
