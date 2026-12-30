// Votes, attendance and coffee without a page jump. Without this script the forms post normally.
document.addEventListener('submit', async (event) => {
  const form = event.target
  if (!form.matches('form[data-live]')) return
  event.preventDefault()
  const button = event.submitter
  const body = new URLSearchParams(new FormData(form, button))
  button.disabled = true
  try {
    const response = await fetch(form.action, { method: 'POST', body })
    if (!response.ok) throw new Error(String(response.status))
    const page = new DOMParser().parseFromString(await response.text(), 'text/html')
    // Swap only the parts that show state, so half-filled forms further down survive.
    for (const selector of ['.felt', '.games']) {
      const fresh = page.querySelector(selector)
      const old = document.querySelector(selector)
      if (!fresh || !old) continue
      // Keep the snack form open, with its text, while someone taps another button.
      const typing = old.querySelector('.bring[open]')
      const target = fresh.querySelector('.bring')
      if (typing && target && !typing.contains(form)) {
        target.open = true
        target.querySelector('[name=was]').value = typing.querySelector('[name=was]').value
      }
      old.replaceWith(fresh)
    }
    // The message to share names who is coming, so it has to follow.
    const share = document.querySelector('.felt [data-share]')
    if (share) for (const other of document.querySelectorAll('[data-share]')) other.dataset.share = share.dataset.share
    document.getElementById(button.dataset.focus ?? button.id)?.focus({ preventScroll: true })
  } catch {
    location.reload()
  }
})

// Entering ratings: every tap counts at once, also fast ones and two for the same number. The requests
// go out one after the other, and the page takes over the server's numbers after the last one.
let ratingQueue = Promise.resolve()
let ratingsOpen = 0
document.addEventListener('submit', (event) => {
  const form = event.target
  if (!form.matches('[data-rating]')) return
  event.preventDefault()
  const button = event.submitter
  const body = new URLSearchParams(new FormData(form, button))
  const count = button.querySelector('[data-count]')
  if (count) {
    count.textContent = `${(parseInt(count.textContent) || 0) + 1}×`
    button.classList.add('on')
  }
  ratingsOpen++
  ratingQueue = ratingQueue.then(async () => {
    const response = await fetch(form.action, { method: 'POST', body })
    if (!response.ok) throw new Error(String(response.status))
    const page = new DOMParser().parseFromString(await response.text(), 'text/html')
    if (--ratingsOpen) return
    const focused = document.activeElement?.id
    document.querySelector('[data-rating]').replaceWith(page.querySelector('[data-rating]'))
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true })
  }).catch(() => location.reload())
})

// Phones open their share menu with every messenger in it. Elsewhere the message is copied.
if (navigator.share || navigator.clipboard) {
  document.documentElement.classList.add('can-share')
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-share]')
    if (!button) return
    const text = button.dataset.share
    const status = button.parentElement.querySelector('[role=status]')
    status.textContent = ''
    try {
      if (navigator.share) return await navigator.share({ text })
    } catch (err) {
      if (err.name === 'AbortError') return // closed the menu
    }
    try {
      await navigator.clipboard.writeText(text)
      status.textContent = 'Kopiert. Jetzt nur noch in den Chat einfügen.'
    } catch {
      status.textContent = 'Das Teilen hat nicht geklappt.'
    }
  })
}

// The copy button only appears where copying works. The link itself is always there to select.
if (navigator.clipboard) {
  for (const button of document.querySelectorAll('[data-copy]')) {
    const field = document.getElementById(button.dataset.copy)
    const status = button.parentElement.querySelector('[role=status]')
    button.hidden = false
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(field.value)
        status.textContent = 'Kopiert. Jetzt nur noch in den Chat einfügen.'
      } catch {
        field.select()
        status.textContent = 'Das hat nicht geklappt. Kopiere den markierten Link bitte selbst.'
      }
    })
  }
}

// Filters a list of games by name. The field stays hidden while the list is short.
for (const label of document.querySelectorAll('[data-filter]')) {
  const items = [...document.getElementById(label.dataset.filter).children]
  if (items.length < 8) continue
  label.hidden = false
  label.querySelector('input').addEventListener('input', (event) => {
    const wanted = event.target.value.trim().toLocaleLowerCase('de')
    for (const item of items) item.hidden = !item.dataset.name.toLocaleLowerCase('de').includes(wanted)
  })
}

// Installing as an app. The settings explain it wherever it leads somewhere: when the browser offers
// its own dialog, on iPhone and iPad, where people have to use the share menu, and on Android, where
// the note tells people with another browser to use Chrome. The start page nudges phone users until
// they install the app or say no. Both answers are remembered on the device.
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
const installHelp = document.querySelector('[data-install]')
const nudge = document.querySelector('[data-nudge]')
if (installed) localStorage.setItem('app', 'installiert')
else if (installHelp || nudge) {
  const button = document.querySelector('[data-install-button]')
  const android = /Android/.test(navigator.userAgent)
  // iPadOS calls itself a Mac, only the touch points give it away.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  let offer = null

  const show = () => {
    const known = localStorage.getItem('app') === 'installiert'
    button.hidden = !offer
    if (installHelp) {
      installHelp.hidden = known || !(offer || android || ios)
      installHelp.querySelector('[data-install-ios]').hidden = !ios
    }
    if (nudge) {
      nudge.hidden = known || !(android || ios) || localStorage.getItem('app-hinweis') === 'aus'
      nudge.querySelector('[data-install-help]').hidden = !!offer
    }
  }

  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    offer = event
    localStorage.removeItem('app') // the browser only offers this while the app is not installed
    show()
  })
  addEventListener('appinstalled', () => {
    offer = null
    localStorage.setItem('app', 'installiert')
    show()
  })
  button.addEventListener('click', async () => {
    const current = offer
    offer = null // an offer can only be used once; the browser sends a new one if needed
    await current?.prompt()
    show()
  })
  nudge?.querySelector('[data-nudge-close]').addEventListener('click', () => {
    localStorage.setItem('app-hinweis', 'aus')
    show()
  })
  show()
  // The section was still hidden when the browser tried to jump to it.
  if (location.hash === '#app') installHelp?.scrollIntoView()
}

// Settings save themselves. Without this script the "Speichern" button does it.
for (const form of document.querySelectorAll('form[data-autosave]')) {
  const status = form.querySelector('[role=status]')
  form.querySelector('button').hidden = true
  form.addEventListener('change', async () => {
    status.textContent = ''
    try {
      const response = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)) })
      if (!response.ok) throw new Error(String(response.status))
      status.textContent = 'Gespeichert.'
    } catch {
      status.textContent = 'Das wurde nicht gespeichert. Versuch es bitte noch einmal.'
    }
  })
}

// Notifications on this device: ask for permission, subscribe, tell the server.
const pushBox = document.querySelector('[data-push]')
if (pushBox) {
  const text = pushBox.querySelector('[data-push-text]')
  const button = pushBox.querySelector('[data-push-button]')
  const toBase64Url = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  const post = async (path, data = {}) => {
    const response = await fetch(path, { method: 'POST', body: new URLSearchParams(data) })
    if (!response.ok) throw new Error(`${path}: ${response.status}`)
  }
  const current = async () => (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()
  let on = false

  const show = (message) => {
    const blocked = Notification.permission === 'denied'
    text.textContent = message ?? (blocked ? 'Du hast Benachrichtigungen für diese Seite blockiert. Erlaube sie in den Einstellungen deines Browsers oder Handys und lade die Seite neu.'
      : on ? 'Auf diesem Gerät sind Benachrichtigungen an.' : 'Auf diesem Gerät sind Benachrichtigungen aus.')
    button.textContent = on ? 'Auf diesem Gerät ausschalten' : 'Auf diesem Gerät einschalten'
    button.hidden = blocked && !on
  }

  const enable = async () => {
    // First, because Safari only asks while it is still handling the tap.
    if ((await Notification.requestPermission()) !== 'granted') return show()
    text.textContent = 'Einen Moment …'
    await navigator.serviceWorker.register('/sw.js')
    const registration = await navigator.serviceWorker.ready
    let subscription = await registration.pushManager.getSubscription()
    const oldKey = subscription?.options.applicationServerKey
    if (oldKey && toBase64Url(oldKey) !== pushBox.dataset.push) {
      await subscription.unsubscribe()
      subscription = null
    }
    // Without a reachable push service some browsers never answer, so stop waiting after a while.
    subscription ??= await Promise.race([
      registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushBox.dataset.push }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Push service did not answer')), 20_000)),
    ])
    await post('/geraet', { endpoint: subscription.endpoint, p256dh: toBase64Url(subscription.getKey('p256dh')), auth: toBase64Url(subscription.getKey('auth')) })
    on = true
    show('Benachrichtigungen sind an. Gleich kommt eine zur Probe.')
  }
  const disable = async () => {
    await post('/geraet/entfernen')
    await (await current())?.unsubscribe()
    on = false
    show()
  }

  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
    current().then((subscription) => {
      on = pushBox.dataset.active === 'true' && !!subscription && Notification.permission === 'granted'
      show()
    })
    button.addEventListener('click', async () => {
      button.disabled = true
      try {
        await (on ? disable() : enable())
      } catch (error) {
        console.error(error)
        show('Das hat nicht geklappt. Versuch es bitte später noch einmal.')
      }
      button.disabled = false
    })
  } else {
    text.textContent = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 && !installed
      ? 'Auf dem iPhone und iPad geht das nur in der App. Wie du sie installierst, steht weiter oben unter „Als App aufs Handy“.'
      : 'Dieser Browser kann keine Benachrichtigungen empfangen.'
  }
}
