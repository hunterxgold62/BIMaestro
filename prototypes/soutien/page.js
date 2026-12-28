const el = id => document.getElementById(id)
const demo = el('zoom')
const video = demo.querySelector('video')
el('enlarge').onclick = () => {
  demo.showModal()
  video.play().catch(() => video.focus())
}
demo.onclose = () => {
  video.pause()
  video.currentTime = 0
}

const alias = el('alias')
alias.oninput = () => {
  const name = alias.value.normalize('NFC').trim()
  el('phrase').textContent = /^[\p{L}\d][\p{L}\d _-]{1,23}$/u.test(name)
    ? 'J’autorise BIMaestro à afficher mon pseudo : ' + name : ''
  el('feedback').textContent = ''
  alias.removeAttribute('aria-invalid')
}
el('copy').onclick = async () => {
  const message = el('phrase').textContent
  if (!message) {
    alias.setAttribute('aria-invalid','true')
    el('feedback').textContent = 'Vérifiez votre pseudo avant de copier la phrase.'
    alias.focus()
    return
  }
  try {
    await navigator.clipboard.writeText(message)
    el('feedback').textContent = 'Phrase copiée. Collez-la dans votre message public sur Ko-fi.'
  } catch {
    el('feedback').textContent = 'Sélectionnez la phrase ci-dessus pour la copier manuellement.'
  }
}

async function credits() {
  const preview = location.protocol === 'file:'
  const status = el('status')
  try {
    let aliases
    if (preview) {
      aliases = []
    } else {
      const response = await fetch('/api/soutiens', {credentials:'omit',signal:AbortSignal.timeout(8000)})
      if (!response.ok) throw Error()
      aliases = (await response.json()).aliases
      if (!Array.isArray(aliases)) throw Error()
    }
    status.textContent = preview ? 'Dans cet aperçu local, la liste des soutiens n’est pas encore connectée à Ko-fi.' : aliases.length
      ? 'Ces personnes ont choisi d’afficher leur pseudo.' : 'Merci aussi aux personnes qui gardent leur soutien privé.'
    const render = count => {
      const list = el('names')
      list.replaceChildren()
      for (const name of aliases.slice(0,count)) {
        const li = document.createElement('li')
        li.textContent = name
        list.append(li)
      }
      el('more').hidden = aliases.length <= count
    }
    render(12)
    el('more').onclick = () => render(aliases.length)
  } catch {
    status.textContent = 'La liste des soutiens est momentanément indisponible.'
  }
}
credits()
