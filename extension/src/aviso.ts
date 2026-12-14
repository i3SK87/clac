/**
 * Las piezas de los avisos que CLAC dibuja dentro de una página: el de las
 * llaves de acceso (llave-aviso.ts) y el de guardar contraseñas (guardar.ts).
 *
 * Los dos se dibujan dentro de un «shadow root» cerrado: la web no puede leer
 * lo que pone ni tocar los botones, y solo se hace caso a las pulsaciones de
 * verdad (`isTrusted`), no a las que se inventa un guion.
 */
import { h, type Hijo } from './dibujar'
import type { RespuestaFondo } from './llave-comun'
import type { Tema } from '@shared/tipos'
import type { Paleta } from 'casa/paletas'

export class FalloClac extends Error {
  constructor(
    mensaje: string,
    public nombre?: string
  ) {
    super(mensaje)
  }
}

/* ---------- Hablar con CLAC, por el service worker ---------- */

export function pedir<T>(mensaje: Record<string, unknown>): Promise<T> {
  return new Promise((resolver, rechazar) => {
    chrome.runtime.sendMessage(mensaje, (r: RespuestaFondo | undefined) => {
      if (chrome.runtime.lastError || !r) return rechazar(new FalloClac(chrome.runtime.lastError?.message ?? 'CLAC no contesta.'))
      if (!r.ok) return rechazar(new FalloClac(r.error ?? 'Algo ha fallado.', r.nombreError))
      resolver(r.datos as T)
    })
  })
}

let hoja: string | null = null

export async function estilos(): Promise<string> {
  if (hoja === null) hoja = await pedir<string>({ tipo: 'estilos' }).catch(() => '')
  return hoja
}

interface Aviso {
  caja: HTMLElement
  cerrar: () => void
}

export function abrirAviso(css: string, estado: { tema: Tema; paleta: Paleta }, etiqueta: string): Aviso {
  const anfitrion = document.createElement('clac-aviso')
  anfitrion.style.cssText = 'all: initial; position: fixed; top: 14px; right: 14px; z-index: 2147483647; display: block;'
  const sombra = anfitrion.attachShadow({ mode: 'closed' })
  const caja = h('div', {
    className: 'aviso',
    role: 'dialog',
    'aria-modal': 'false',
    'aria-label': etiqueta,
    'data-theme': estado.tema === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : estado.tema,
    'data-palette': estado.paleta
  })
  const estilo = document.createElement('style')
  estilo.textContent = css
  sombra.append(estilo, caja)
  document.documentElement.append(anfitrion)
  return { caja, cerrar: () => anfitrion.remove() }
}

export function boton(texto: string, clase: string, alPulsar: () => void, dibujo?: Hijo): HTMLButtonElement {
  return h(
    'button',
    {
      type: 'button',
      className: `btn ${clase}`,
      onClick: (ev: Event) => {
        if (!ev.isTrusted) return
        alPulsar()
      }
    },
    dibujo,
    texto
  ) as HTMLButtonElement
}
