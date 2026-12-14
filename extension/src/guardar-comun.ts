/**
 * Lo que el fondo le cuenta al aviso de guardar (guardar.ts). Sin contraseña:
 * esa se queda en el fondo y no vuelve nunca a la página.
 */
import type { Tema } from '@shared/tipos'
import type { Paleta } from 'casa/paletas'

export interface Pendiente {
  que: 'nueva' | 'cambiada'
  /** La web donde la escribiste, que puede no ser la de ahora: tras entrar, muchas webs te llevan a otra. */
  dominio: string
  usuario: string
  tema: Tema
  paleta: Paleta
}
