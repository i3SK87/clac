/**
 * Desbloquear con Windows Hello: el PIN de Windows, la huella o la cara.
 *
 * Desde la 1.7.0 CLAC solo se bloquea a mano (el botón, la bandeja, Ctrl+Mayús+L).
 * Si Hello está activado, se vuelve a entrar con él: la clave de la cuenta ya
 * está guardada en este equipo (ver claveCuenta.ts) y Hello es la puerta que
 * pregunta si eres tú antes de usarla. Sin Hello, la contraseña maestra.
 */

let esperando = false

/** Hay un diálogo de Hello abierto: el acceso rápido no se esconde por perder el foco. */
export function helloEsperando(): boolean {
  return esperando
}

export function marcarEsperando(valor: boolean): void {
  esperando = valor
}

/** Lo que dice Windows, contado para quien está delante. */
export function motivoHello(resultado: string | null): string {
  switch (resultado) {
    case 'Canceled':
      return 'Cancelado.'
    case 'RetriesExhausted':
      return 'Demasiados intentos. Entra con la contraseña maestra.'
    case 'DeviceBusy':
      return 'Windows Hello está ocupado. Prueba otra vez en un momento.'
    case 'NotConfiguredForUser':
      return 'Windows Hello no está configurado en tu cuenta de Windows.'
    case 'DeviceNotPresent':
      return 'Este equipo no tiene cómo usar Windows Hello ahora mismo.'
    case 'DisabledByPolicy':
      return 'Windows Hello está desactivado en este equipo.'
    case null:
      return 'No se ha podido preguntar a Windows Hello.'
    default:
      return `Windows Hello ha dicho que no (${resultado}).`
  }
}
