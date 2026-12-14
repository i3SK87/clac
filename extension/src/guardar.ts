/**
 * «¿Guardar en CLAC?»: lo que hace que CLAC se adelante al navegador.
 *
 * Vive en el mundo aparte de la extensión, en todas las webs, si le has dado
 * permiso desde el candado (el mismo de las llaves de acceso). Hace dos cosas:
 *
 * 1. **Mira qué envías.** Al enviar un formulario con una contraseña escrita
 *    (con el botón, con Intro o con el `submit` de la web), le pasa al fondo el
 *    usuario y la contraseña. El usuario se busca en el mismo formulario y, si
 *    la web lo pide en una pantalla y la contraseña en otra, se recuerda el que
 *    escribiste antes en esa pestaña.
 * 2. **Pregunta.** Al cargar cada página, y un momento después de enviar, le
 *    pregunta al fondo si hay algo pendiente en esta pestaña. Si CLAC no lo
 *    tiene, sale el aviso: guardar, o cambiar la contraseña si ese usuario ya
 *    estaba. Si ya lo tiene igual, no sale nada.
 *
 * El aviso va en un «shadow root» cerrado y solo atiende pulsaciones de verdad.
 * La contraseña no vuelve nunca a la página: la guarda el fondo y la guarda
 * CLAC con el origen que dice el navegador.
 */
import { h, icono, type Hijo } from './dibujar'
import { FalloClac, abrirAviso, boton, estilos, pedir } from './aviso'
import type { Pendiente } from './guardar-comun'

/** El icono de CLAC, metido al compilar: en la página no se puede pedir un archivo de la extensión. */
declare const __ICONO_CLAC__: string

/* ---------- Leer el formulario ---------- */

const TIPOS_USUARIO = new Set(['text', 'email', 'tel', ''])
const PISTA_USUARIO = /user|email|e-mail|login|mail|correo|usuario|account|cuenta|identifier|nombre/i

function visible(el: HTMLElement): boolean {
  if (el.hidden || (el as HTMLInputElement).disabled) return false
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
}

function esContrasena(el: Element): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.type === 'password'
}

function pareceUsuario(el: Element): el is HTMLInputElement {
  if (!(el instanceof HTMLInputElement)) return false
  if (!TIPOS_USUARIO.has(el.type)) return false
  const auto = (el.autocomplete || '').toLowerCase()
  if (auto.includes('username') || auto.includes('email')) return true
  if (el.type === 'email') return true
  return PISTA_USUARIO.test(`${el.name} ${el.id} ${el.getAttribute('aria-label') ?? ''} ${el.placeholder}`)
}

/** De entre las contraseñas escritas, la que vale: en un cambio de contraseña, la nueva. */
function contrasenaBuena(campos: HTMLInputElement[]): HTMLInputElement | null {
  const llenos = campos.filter((c) => c.value)
  if (llenos.length === 0) return null
  const nueva = llenos.find((c) => c.autocomplete === 'new-password')
  if (nueva) return nueva
  // Actual, nueva y repetida: la del medio. Nueva y repetida: cualquiera de las dos.
  if (llenos.length >= 3) return llenos[1]
  if (llenos.length === 2 && llenos[0].value === llenos[1].value) return llenos[0]
  return llenos[0]
}

/** El usuario que va con esa contraseña: el último que parece usuario antes de ella. */
function usuarioPara(raiz: ParentNode, contrasena: HTMLInputElement): string {
  const campos = Array.from(raiz.querySelectorAll('input')).filter((el) => el.value.trim() && pareceUsuario(el))
  const antes = campos.filter((el) => el.compareDocumentPosition(contrasena) & Node.DOCUMENT_POSITION_FOLLOWING)
  const elegido = antes.at(-1) ?? campos[0]
  if (elegido) return elegido.value.trim()
  // Sin pistas: el último campo de texto con algo escrito antes de la contraseña.
  const texto = Array.from(raiz.querySelectorAll('input')).filter(
    (el) => TIPOS_USUARIO.has(el.type) && el.value.trim() && el.compareDocumentPosition(contrasena) & Node.DOCUMENT_POSITION_FOLLOWING
  )
  return texto.at(-1)?.value.trim() ?? ''
}

let ultimoEnvio = ''
let ultimaVez = 0

/** Se ha enviado algo desde `origen` (un formulario, un botón, un campo). */
function enviado(origen: Element | null): void {
  const raiz: ParentNode = origen?.closest('form') ?? document
  let campos = Array.from(raiz.querySelectorAll('input')).filter(esContrasena)
  // Hay webs que ponen la contraseña fuera del <form> del botón.
  if (campos.filter((c) => c.value).length === 0 && raiz !== document) {
    campos = Array.from(document.querySelectorAll('input')).filter(esContrasena)
  }
  const contrasena = contrasenaBuena(campos.filter((c) => c.value && (visible(c) || c === document.activeElement)))
  if (!contrasena) return
  const usuario = usuarioPara(contrasena.form ?? raiz, contrasena) || usuarioPara(document, contrasena)
  // El clic y el submit del mismo envío llegan los dos: con uno basta.
  const huella = `${usuario}\u0000${contrasena.value}`
  if (huella === ultimoEnvio && Date.now() - ultimaVez < 3000) return
  ultimoEnvio = huella
  ultimaVez = Date.now()
  void pedir({ tipo: 'guardarCapturado', usuario, contrasena: contrasena.value }).catch(() => undefined)
  // Si la web no cambia de página (las que se hacen con JavaScript), se pregunta aquí mismo.
  window.setTimeout(() => void mirarPendiente(), 1500)
}

const TEXTO_ENVIO = /entrar|iniciar|acceder|acceso|log ?in|sign ?in|sign ?up|continu|siguiente|next|registr|crear|guardar|save|enviar|submit|cambiar|actualizar|change|update|confirm/i

/** Un botón que envía: el de enviar de un formulario, o uno que lo dice en su texto. */
function esBotonDeEnvio(el: Element | null): Element | null {
  const b = el?.closest('button, input[type="submit"], input[type="image"], [role="button"]')
  if (!b) return null
  if ((b instanceof HTMLButtonElement || b instanceof HTMLInputElement) && b.type === 'submit' && b.form) return b
  const texto = `${b.textContent ?? ''} ${b.getAttribute('aria-label') ?? ''} ${(b as HTMLInputElement).value ?? ''}`
  // El ojo de «mostrar contraseña» y compañía no envían nada.
  return TEXTO_ENVIO.test(texto) ? b : null
}

document.addEventListener('submit', (ev) => enviado(ev.target as Element), true)
document.addEventListener(
  'click',
  (ev) => {
    if (!ev.isTrusted) return
    const b = esBotonDeEnvio(ev.target as Element)
    if (b) enviado(b)
  },
  true
)
document.addEventListener(
  'keydown',
  (ev) => {
    if (!ev.isTrusted || ev.key !== 'Enter') return
    const el = ev.target
    if (el instanceof HTMLInputElement && (esContrasena(el) || pareceUsuario(el))) enviado(el)
  },
  true
)
// El usuario de las webs que lo piden en una pantalla y la contraseña en otra.
document.addEventListener(
  'change',
  (ev) => {
    const el = ev.target
    if (!ev.isTrusted || !(el instanceof HTMLInputElement) || !pareceUsuario(el) || !el.value.trim()) return
    void pedir({ tipo: 'guardarUsuario', usuario: el.value.trim() }).catch(() => undefined)
  },
  true
)

/* ---------- El aviso ---------- */

let abierto = false

async function mirarPendiente(): Promise<void> {
  if (abierto || window.top !== window) return
  let pendiente: Pendiente | null
  try {
    pendiente = await pedir<Pendiente | null>({ tipo: 'guardarPendiente' })
  } catch {
    return
  }
  if (!pendiente || abierto) return
  abierto = true
  const css = await estilos()
  ensenar(pendiente, css)
}

function ensenar(p: Pendiente, css: string): void {
  const { caja, cerrar } = abrirAviso(css, p, 'CLAC, guardar contraseña')
  const terminar = (): void => {
    cerrar()
    abierto = false
  }
  const pintar = (...cuerpo: Hijo[]): void =>
    caja.replaceChildren(
      h(
        'div',
        { className: 'aviso-cabecera' },
        h('img', { src: `data:image/png;base64,${__ICONO_CLAC__}`, width: '18', height: '18', alt: '' }),
        h('strong', {}, 'CLAC'),
        h('span', { className: 'aviso-web' }, p.dominio)
      ),
      h('div', { className: 'aviso-cuerpo' }, ...cuerpo)
    )

  const decidir = (guardar: boolean): void => {
    if (!guardar) {
      void pedir({ tipo: 'guardarDecidir', guardar: false }).catch(() => undefined)
      return terminar()
    }
    pintar(h('p', { className: 'aviso-texto' }, 'Guardando…'))
    pedir<{ accion: string; titulo: string }>({ tipo: 'guardarDecidir', guardar: true })
      .then((r) => {
        pintar(
          h('h2', { className: 'aviso-h2' }, icono('save', 16), r.accion === 'actualizado' ? 'Actualizado en CLAC' : 'Guardado en CLAC'),
          h('p', { className: 'aviso-texto' }, `«${r.titulo}».`)
        )
        window.setTimeout(terminar, 2500)
      })
      .catch((e: unknown) => {
        const mensaje = e instanceof FalloClac ? e.message : String(e)
        pintar(
          h('h2', { className: 'aviso-h2' }, icono('alert', 16), 'No se ha podido guardar'),
          h('p', { className: 'aviso-texto' }, mensaje),
          h('div', { className: 'aviso-botones' }, boton('Cerrar', 'primary', terminar))
        )
      })
  }

  const quien = p.usuario ? ` de ${p.usuario}` : ''
  if (p.que === 'cambiada') {
    pintar(
      h('h2', { className: 'aviso-h2' }, icono('refresh', 16), '¿Actualizar en CLAC?'),
      h('p', { className: 'aviso-texto' }, `Has entrado en ${p.dominio} con otra contraseña${quien}. CLAC guarda la de antes en el historial.`),
      h('div', { className: 'aviso-botones' }, boton('Ahora no', 'ghost', () => decidir(false)), boton('Actualizar', 'primary', () => decidir(true)))
    )
  } else {
    pintar(
      h('h2', { className: 'aviso-h2' }, icono('save', 16), '¿Guardar en CLAC?'),
      h('p', { className: 'aviso-texto' }, `La contraseña${quien} en ${p.dominio}.`),
      h('div', { className: 'aviso-botones' }, boton('Ahora no', 'ghost', () => decidir(false)), boton('Guardar', 'primary', () => decidir(true)))
    )
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void mirarPendiente(), { once: true })
else void mirarPendiente()
