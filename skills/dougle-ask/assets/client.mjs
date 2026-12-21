import { mount } from './view.mjs'

const token = location.hash.slice(1)
history.replaceState(null, '', '/')
const host = document.querySelector('#view')
function end() {
  host.shadowRoot?.replaceChildren()
  host.replaceWith('이 조사 화면의 연결이 끝났습니다. 현재 CLI 세션에서 링크를 다시 확인해 주세요.')
}
window.addEventListener('pagehide', end, { once: true })

async function start() {
  if (!/^[a-f0-9]{48}$/.test(token)) throw Error()
  const [css, response] = await Promise.all([
    fetch('/view.css').then(r => r.text()),
    fetch('/stream', { headers: { Authorization: 'Bearer ' + token } }),
  ])
  if (!response.ok) throw Error()
  const draw = mount(host, css)
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { done, value } = await stream.read()
    if (done) return
    const parts = (buffer + value).split('\n\n')
    buffer = parts.pop()
    for (const line of parts) if (line.startsWith('data: ')) draw(JSON.parse(line.slice(6)))
  }
}
start().then(end, end)
