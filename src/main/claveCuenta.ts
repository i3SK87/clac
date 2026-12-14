/**
 * La clave de la cuenta, guardada en este equipo para que CLAC se abra sola.
 *
 * Desde la 1.7.0 CLAC no se bloquea por su cuenta: ni por un rato sin usar el
 * ordenador, ni con Win+L, ni al suspender, y al arrancar se abre sin pedir la
 * contraseña maestra. Para eso la clave de la cuenta (la que abre todas las
 * cajas fuertes) vive en un archivo cifrado con `safeStorage`, que en Windows
 * es DPAPI: solo la descifra esta cuenta de Windows en este equipo.
 *
 * Es la misma protección que tienen las contraseñas que guarda el navegador:
 * quien entra en tu sesión de Windows, entra en CLAC. Lo que sigue a salvo es
 * la copia de la caja fuerte que sale del equipo (la de OneDrive, una memoria
 * USB): sin este archivo ni la contraseña maestra no se abre.
 *
 * La contraseña maestra no cambia la clave de la cuenta, solo la envuelve: al
 * cambiarla, este archivo sigue valiendo. Si alguna vez no abre (una copia
 * restaurada de otra caja), se borra y CLAC pide la maestra como antes.
 */
import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function ruta(): string {
  return join(app.getPath('userData'), 'clave-cuenta.bin')
}

/** Guarda la clave que recibe. No la borra: es de quien llama. */
export function guardarClaveCuenta(clave: Buffer): void {
  if (!safeStorage.isEncryptionAvailable()) return
  writeFileSync(ruta(), safeStorage.encryptString(clave.toString('base64')))
}

/** La clave guardada, descifrada. Quien la pide la borra al acabar. */
export function leerClaveCuenta(): Buffer | null {
  const archivo = ruta()
  if (!existsSync(archivo)) return null
  try {
    return Buffer.from(safeStorage.decryptString(readFileSync(archivo)), 'base64')
  } catch {
    // De otra cuenta de Windows, o dañada: como si no estuviera.
    return null
  }
}

export function hayClaveCuenta(): boolean {
  return existsSync(ruta())
}

export function borrarClaveCuenta(): void {
  rmSync(ruta(), { force: true })
}
