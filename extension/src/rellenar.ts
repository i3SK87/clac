/**
 * Rellenar al cargar la página.
 *
 * Vive en el mundo aparte de la extensión, en todas las webs, con el mismo
 * permiso del candado que las llaves y el aviso de guardar. Cuando en la página
 * hay un campo de contraseña vacío (o el de usuario de las webs que piden la
 * contraseña en otra pantalla), le pregunta a CLAC qué cuentas tiene de esa web:
 *
 * - **Una:** la rellena sin preguntar.
 * - **Varias:** sale el aviso con la lista y rellena la que pulses.
 * - **Ninguna:** no pasa nada.
 *
 * Mira también lo que la web monta después de cargar (las que enseñan el
 * formulario en una ventanita o en un segundo paso). No envía el formulario:
 * rellena y eres tú quien pulsa «Entrar», como con el candado.
 *
 * CLAC solo da las cuentas de la web desde la que se piden, y el origen lo pone
 * el navegador, no la página. No rellena en formularios de crear cuenta ni de
 * cambiar contraseña (los que tienen más de un campo de contraseña o piden una
 * nueva), ni dentro de marcos, ni vuelve a rellenar un campo que hayas vaciado.
 */
import { h, icono } from './dibujar'
import { abrirAviso, boton, estilos, pedir } from './aviso'
import { rellenarPagina } from './pagina'
import type { ListaRellenar } from './guardar-comun'
import type { Credenciales, CuentaWeb } from '@shared/navegador'

/** El icono de CLAC, metido al compilar: en la página no se puede pedir un archivo de la extensión. */
declare const __ICONO_CLAC__: string

/** Los campos que ya se han rellenado (o que había cuando se rellenó): no se vuelven a tocar. */
const vistos = new WeakSet<HTMLInputElement>()
/** La cuenta elegida en el aviso: la de los pasos siguientes de esta misma página. */
let elegida: string | null = null
/** El aviso de elegir sale una vez por página. */
let preguntado = false
let ocupado = false
/** CLAC no tiene nada de esta web: no se le vuelve a preguntar en esta página. */
let sinCuentas = false

function visible(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly) return false
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  const s = getComputedStyle(el)
  return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05
}

/** Si en la página hay algo que rellenar ahora mismo. */
function hayQueRellenar(): boolean {
  const campos = Array.from(document.querySelectorAll('input')).filter(visible)
  const claves = campos.filter((c) => c.type === 'password')
  // Crear cuenta o cambiar contraseña: ahí no se rellena nada.
  if (claves.length >= 2 || claves.some((c) => c.autocomplete === 'new-password')) return false
  if (claves.length === 1) return !claves[0].value && !vistos.has(claves[0])
  // El primer paso de las webs que piden la contraseña después.
  return campos.some((c) => c.type !== 'password' && c.autocomplete.includes('username') && !c.value && !vistos.has(c))
}

async function rellenarCon(id: string): Promise<void> {
  const c = await pedir<Credenciales>({ tipo: 'rellenarDe', elementoId: id })
  const antes = document.activeElement
  rellenarPagina(c.usuario, c.contrasena, null)
  for (const campo of Array.from(document.querySelectorAll('input'))) vistos.add(campo)
  // Rellenar pone el foco en cada campo; se devuelve a donde estaba.
  if (antes instanceof HTMLElement && antes !== document.body) antes.focus()
  else (document.activeElement as HTMLElement | null)?.blur()
}

function elegir(lista: ListaRellenar, css: string): void {
  const { caja, cerrar } = abrirAviso(css, lista, 'CLAC, elegir cuenta')
  const fila = (cuenta: CuentaWeb): HTMLElement =>
    h(
      'button',
      {
        type: 'button',
        className: 'aviso-fila',
        onClick: (ev: Event) => {
          if (!ev.isTrusted) return
          elegida = cuenta.id
          cerrar()
          void rellenarCon(cuenta.id).catch(() => undefined)
        }
      },
      icono('user', 15),
      h(
        'span',
        { className: 'aviso-textos' },
        h('span', { className: 'aviso-titulo' }, cuenta.usuario || cuenta.titulo),
        h('span', { className: 'aviso-sub' }, cuenta.usuario ? cuenta.titulo : 'Sin usuario')
      )
    )
  caja.replaceChildren(
    h(
      'div',
      { className: 'aviso-cabecera' },
      h('img', { src: `data:image/png;base64,${__ICONO_CLAC__}`, width: '18', height: '18', alt: '' }),
      h('strong', {}, 'CLAC'),
      h('span', { className: 'aviso-web' }, location.hostname.replace(/^www\./, ''))
    ),
    h(
      'div',
      { className: 'aviso-cuerpo' },
      h('h2', { className: 'aviso-h2' }, icono('key', 16), '¿Con qué cuenta entras?'),
      h('div', { className: 'aviso-lista' }, ...lista.cuentas.map(fila)),
      h('div', { className: 'aviso-botones' }, boton('Ahora no', 'ghost', cerrar))
    )
  )
}

async function intentar(): Promise<void> {
  if (ocupado || sinCuentas || window.top !== window || !hayQueRellenar()) return
  ocupado = true
  try {
    if (elegida) return await rellenarCon(elegida)
    const lista = await pedir<ListaRellenar>({ tipo: 'rellenarLista' })
    if (lista.cuentas.length === 0) sinCuentas = true
    if (lista.cuentas.length === 1) return await rellenarCon(lista.cuentas[0].id)
    if (lista.cuentas.length > 1 && !preguntado) {
      preguntado = true
      elegir(lista, await estilos())
    }
  } catch {
    // CLAC cerrada, bloqueada o sin nada de esta web: la página sigue como estaba.
  } finally {
    ocupado = false
  }
}

let espera: ReturnType<typeof setTimeout> | undefined
function prontoOtraVez(): void {
  clearTimeout(espera)
  espera = setTimeout(() => void intentar(), 400)
}

function empezar(): void {
  void intentar()
  // Lo que la web monte después: formularios en ventanitas, segundos pasos.
  new MutationObserver(prontoOtraVez).observe(document.documentElement, { childList: true, subtree: true })
  // Y lo que pinta tarde aunque no añada nada nuevo (campos que pasan a verse).
  window.addEventListener('load', prontoOtraVez, { once: true })
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', empezar, { once: true })
else empezar()
