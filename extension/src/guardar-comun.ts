/**
 * Lo que el fondo les cuenta a los guiones de guardar (guardar.ts) y de rellenar
 * (rellenar.ts). En el de guardar, sin contraseña:
 * esa se queda en el fondo y no vuelve nunca a la página.
 */
import type { Tema } from '@shared/tipos'
import type { Paleta } from 'casa/paletas'
import type { CuentaWeb } from '@shared/navegador'

export interface Pendiente {
  que: 'nueva' | 'cambiada'
  /** La web donde la escribiste, que puede no ser la de ahora: tras entrar, muchas webs te llevan a otra. */
  dominio: string
  usuario: string
  tema: Tema
  paleta: Paleta
}

/** Las cuentas de la web en la que estás, para rellenar al cargar (rellenar.ts). Sin contraseñas. */
export interface ListaRellenar {
  cuentas: CuentaWeb[]
  tema: Tema
  paleta: Paleta
}
