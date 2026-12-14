/**
 * Lo que hace el fondo de la extensión con el aviso de guardar (guardar.ts):
 * apuntar por pestaña lo que envías, preguntar a CLAC si ya lo tiene y
 * guardarlo cuando lo confirmas.
 *
 * Va aparte del fondo para poder probarlo en Node con una caja de verdad: el
 * almacén y el puente con CLAC se le dan hechos. En la extensión, el almacén es
 * `chrome.storage.session`: en memoria, nunca en el disco, y fuera del alcance
 * de los guiones de las páginas.
 *
 * El origen de todo lo que se guarda lo pone quien llama con lo que dice el
 * navegador (`sender.origin`), nunca la página.
 */
import type { RespuestaFondo } from './llave-comun'
import type { Pendiente } from './guardar-comun'
import { dominioBase, dominioDe } from '@shared/webs'
import type { EstadoNavegador, Peticion, QuePropuesta, Respuesta, ResultadoGuardar } from '@shared/navegador'

// Repartido por cada rama de la unión: si no, se quedaría en lo común a todas.
type SinId<T> = T extends unknown ? Omit<T, 'id'> : never

export interface Almacen {
  leer: (clave: string) => Promise<unknown>
  poner: (clave: string, valor: unknown) => Promise<void>
  quitar: (claves: string | string[]) => Promise<void>
  pedirAClac: (p: SinId<Peticion>) => Promise<Respuesta>
}

/** Lo enviado se ofrece durante tres minutos, en esa pestaña y en las páginas a las que te lleve. */
const PLAZO_GUARDAR = 3 * 60_000
/** El usuario escrito en una pantalla, para la contraseña de la siguiente. */
const PLAZO_USUARIO = 10 * 60_000

interface Capturado {
  origen: string
  usuario: string
  contrasena: string
  hasta: number
}

interface UsuarioRecordado {
  base: string
  usuario: string
  hasta: number
}

const claveCapturado = (pestana: number): string => `guardar:${pestana}`
const claveUsuario = (pestana: number): string => `usuario:${pestana}`

export function crearGuardado(a: Almacen): {
  atender: (tipo: string, mensaje: Record<string, unknown>, pestana: number, origen: string) => Promise<RespuestaFondo>
  olvidarPestana: (pestana: number) => Promise<void>
} {
  async function leerSesion<T>(clave: string): Promise<T | null> {
    const v = (await a.leer(clave)) as (T & { hasta: number }) | undefined
    if (!v) return null
    if (v.hasta < Date.now()) {
      await a.quitar(clave)
      return null
    }
    return v
  }

  async function atender(tipo: string, mensaje: Record<string, unknown>, pestana: number, origen: string): Promise<RespuestaFondo> {
    const texto = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 1000) : '')
    if (tipo === 'guardarUsuario') {
      const usuario = texto(mensaje.usuario).trim()
      if (usuario) {
        const v: UsuarioRecordado = { base: dominioBase(origen), usuario, hasta: Date.now() + PLAZO_USUARIO }
        await a.poner(claveUsuario(pestana), v)
      }
      return { ok: true }
    }
    if (tipo === 'guardarCapturado') {
      const contrasena = texto(mensaje.contrasena)
      if (!contrasena) return { ok: true }
      let usuario = texto(mensaje.usuario).trim()
      if (!usuario) {
        const recordado = await leerSesion<UsuarioRecordado>(claveUsuario(pestana))
        if (recordado && recordado.base === dominioBase(origen)) usuario = recordado.usuario
      }
      const v: Capturado = { origen, usuario, contrasena, hasta: Date.now() + PLAZO_GUARDAR }
      await a.poner(claveCapturado(pestana), v)
      return { ok: true }
    }
    const capturado = await leerSesion<Capturado>(claveCapturado(pestana))
    if (tipo === 'guardarPendiente') {
      if (!capturado) return { ok: true, datos: null }
      const que = await a.pedirAClac({ tipo: 'propuesta', origen: capturado.origen, usuario: capturado.usuario, contrasena: capturado.contrasena })
      // Bloqueada, cerrada o ya lo tiene igual: no hay nada que preguntar.
      if (!que.ok || (que.datos as QuePropuesta) === 'igual') {
        await a.quitar(claveCapturado(pestana))
        return { ok: true, datos: null }
      }
      const estado = await a.pedirAClac({ tipo: 'estado' })
      const e = estado.datos as EstadoNavegador | undefined
      const pendiente: Pendiente = {
        que: que.datos as 'nueva' | 'cambiada',
        dominio: dominioDe(capturado.origen),
        usuario: capturado.usuario,
        tema: e?.tema ?? 'system',
        paleta: e?.paleta ?? 'grafito'
      }
      return { ok: true, datos: pendiente }
    }
    if (tipo === 'guardarDecidir') {
      await a.quitar(claveCapturado(pestana))
      if (mensaje.guardar !== true) return { ok: true }
      if (!capturado) return { ok: false, error: 'Ha pasado demasiado tiempo. Vuelve a entrar y te lo pregunto otra vez.' }
      const r = await a.pedirAClac({ tipo: 'guardarWeb', origen: capturado.origen, usuario: capturado.usuario, contrasena: capturado.contrasena })
      if (!r.ok) return { ok: false, error: r.cerrada ? 'CLAC no está abierta.' : (r.error ?? 'No se ha podido guardar.') }
      return { ok: true, datos: r.datos as ResultadoGuardar }
    }
    return { ok: false, error: 'No sé qué es eso.' }
  }

  return {
    atender,
    olvidarPestana: (pestana) => a.quitar([claveCapturado(pestana), claveUsuario(pestana)])
  }
}
