/**
 * Prueba de humo del núcleo de CLAC. Corre en Node 24 pelado, sin Electron y
 * sobre carpetas temporales: no toca ninguna caja fuerte de verdad.
 *
 *   npm test
 */
import { mkdirSync as fs_mkdir_raw, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync, crc32 } from 'node:zlib'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { atender, type Piezas } from '../src/main/navegador/protocolo'
import { PETICIONES_DE_PAGINA, type EstadoLlaves, type RespuestaCrearLlave, type RespuestaFirmarLlave } from '../src/shared/navegador'
import { llavesDe, rpIdDe } from '../src/shared/llaves'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { arrancarPortero } from '../src/main/navegador/portero'
import { lanzarPowerShell } from '../src/main/powershell'

import { enteroAleatorio, barajar } from '../src/shared/aleatorio'
import { ALFABETO, formatearClave, leerClave, nuevaClaveSecreta, nuevoIdCuenta } from '../src/shared/claveSecreta'
import { OPCIONES_POR_DEFECTO, SIMBOLOS, generar, llana, trocear } from '../src/shared/generador'
import { fortaleza } from '../src/shared/fortaleza'
import { base32ABytes, bytesABase32, codigoTotp, formatearCodigo, hotp, leerTotp, segundosRestantes } from '../src/shared/totp'
import { colorDe, dominioBase, dominioDe, esSinCifrar, inicialDe, normalizarWeb } from '../src/shared/webs'
import { nombrePrograma } from '../src/shared/programas'
import { finDeValidez, mostrarFecha } from '../src/shared/fechas'
import { escribirCsv, leerCsv } from '../src/shared/csv'
import { desde1pux, leerExportacion } from '../src/shared/importar'
import { revisar } from '../src/shared/watchtower'
import { CATEGORIAS, categoria, contrasenaDe, seccionesDePlantilla, subtituloDe, usuarioDe } from '../src/shared/categorias'
import { PALABRAS } from '../src/shared/palabras'
import type { Detalle, ElementoEntrada, ElementoLista, EstadoSesion, Seccion } from '../src/shared/tipos'

import { abrir, derivarClaveDesbloqueo, sellar, ErrorDescifrado, KDF_POR_DEFECTO } from '../src/main/boveda/cripto'
import { CajaFuerte, ErrorBloqueada, ErrorContrasena } from '../src/main/boveda/boveda'
import { copiarEnCarpeta, hacerCopia } from '../src/main/boveda/db'
import { leerZip } from '../src/main/boveda/zip'
import { exportarCsv, exportarJson } from '../src/main/boveda/exportar'
import { generarClaveSsh } from '../src/main/boveda/ssh'
import { guardarAjustes, leerAjustes } from '../src/main/boveda/ajustes'
import { construirKitHtml } from '../src/main/kit'

const fs_mkdir = (dir: string): void => void fs_mkdir_raw(dir, { recursive: true })

let passed = 0
let failed = 0

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    console.log(`  FALLO ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function equal(name: string, actual: unknown, expected: unknown): void {
  check(name, Object.is(actual, expected), `esperado ${String(expected)}, obtenido ${String(actual)}`)
}

function throws(name: string, fn: () => unknown, pattern?: RegExp | (new (...a: never[]) => Error)): void {
  try {
    fn()
    check(name, false, 'no lanzó nada')
  } catch (error) {
    if (!pattern) return check(name, true)
    if (pattern instanceof RegExp) check(name, pattern.test((error as Error).message), (error as Error).message)
    else check(name, error instanceof pattern, String(error))
  }
}

function section(title: string): void {
  console.log(`\n${title}`)
}

const carpetas: string[] = []
function carpetaTemporal(): string {
  const dir = mkdtempSync(join(tmpdir(), 'clac-prueba-'))
  carpetas.push(dir)
  return dir
}

/** Un login listo para guardar. */
function login(bovedaId: string, titulo: string, usuario: string, contrasena: string, web = ''): ElementoEntrada {
  const secciones = seccionesDePlantilla('login')
  for (const c of secciones[0].campos) {
    if (c.clave === 'usuario') c.valor = usuario
    if (c.clave === 'contrasena') c.valor = contrasena
  }
  return { bovedaId, categoria: 'login', titulo, webs: web ? [web] : [], etiquetas: [], favorito: false, secciones, notas: '' }
}

/** Un zip hecho a mano, para probar el lector. */
function hacerZip(archivos: Record<string, string>): Buffer {
  const locales: Buffer[] = []
  const centrales: Buffer[] = []
  let desplazamiento = 0
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const datos = Buffer.from(contenido, 'utf8')
    const comprimido = deflateRawSync(datos)
    const nombreB = Buffer.from(nombre, 'utf8')
    const suma = crc32(datos) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(suma, 14)
    local.writeUInt32LE(comprimido.length, 18)
    local.writeUInt32LE(datos.length, 22)
    local.writeUInt16LE(nombreB.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(suma, 16)
    central.writeUInt32LE(comprimido.length, 20)
    central.writeUInt32LE(datos.length, 24)
    central.writeUInt16LE(nombreB.length, 28)
    central.writeUInt32LE(desplazamiento, 42)
    locales.push(local, nombreB, comprimido)
    centrales.push(central, nombreB)
    desplazamiento += 30 + nombreB.length + comprimido.length
  }
  const dirCentral = Buffer.concat(centrales)
  const fin = Buffer.alloc(22)
  fin.writeUInt32LE(0x06054b50, 0)
  fin.writeUInt16LE(Object.keys(archivos).length, 8)
  fin.writeUInt16LE(Object.keys(archivos).length, 10)
  fin.writeUInt32LE(dirCentral.length, 12)
  fin.writeUInt32LE(desplazamiento, 16)
  return Buffer.concat([...locales, dirCentral, fin])
}

async function main(): Promise<void> {
  /* ================================================================ */
  section('Azar')
  {
    const cuenta = new Array(7).fill(0)
    for (let i = 0; i < 70_000; i++) cuenta[enteroAleatorio(7)]++
    check('enteroAleatorio cae siempre dentro del rango', cuenta.reduce((a, b) => a + b) === 70_000)
    check('y reparte parejo (±5 %)', cuenta.every((n) => Math.abs(n - 10_000) < 500), cuenta.join(','))
    const b = barajar([1, 2, 3, 4, 5, 6, 7, 8])
    equal('barajar no pierde ni inventa elementos', [...b].sort().join(''), '12345678')
    throws('un rango de cero no existe', () => enteroAleatorio(0))
  }

  /* ================================================================ */
  section('Clave secreta')
  {
    equal('el alfabeto tiene 31 signos', ALFABETO.length, 31)
    check('y ninguno de los que se confunden', ![...'01IOU'].some((c) => ALFABETO.includes(c)))
    const id = nuevoIdCuenta()
    const clave = nuevaClaveSecreta(id)
    const texto = formatearClave(clave)
    equal('34 signos más 6 guiones', texto.length, 40)
    equal('empieza por la versión', texto.slice(0, 3), 'C1-')
    equal('lleva el identificador de la cuenta', texto.slice(3, 9), id)
    const leida = leerClave(texto.toLowerCase().replace(/-/g, ' '))
    check('se lee en minúsculas y con espacios', 'clave' in leida && leida.clave.secreto === clave.secreto)
    const conO = leerClave(texto.slice(0, -1) + 'O')
    check('una O da un error que explica por qué', 'error' in conO && /no lleva 0, 1, I, O ni U/.test(conO.error))
    const corta = leerClave(texto.slice(0, -2))
    check('si falta un signo, lo dice', 'error' in corta && /Tiene 32 signos y son 34/.test(corta.error))
    const otra = leerClave('X1' + texto.slice(2))
    check('otra versión no vale', 'error' in otra)
    check('las entropías cuadran: 26 × log2(31) > 128 bits', 26 * Math.log2(31) > 128)
  }

  /* ================================================================ */
  section('Generador')
  {
    const a = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'aleatoria', largo: 20 })
    equal('aleatoria de 20', a.valor.length, 20)
    check('con cifra, mayúscula, minúscula y símbolo', /\d/.test(a.valor) && /[A-Z]/.test(a.valor) && /[a-z]/.test(a.valor) && [...a.valor].some((c) => SIMBOLOS.includes(c)))
    check('unos 125 bits', a.bits > 120 && a.bits < 130, String(a.bits))
    const sin = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'aleatoria', largo: 40, simbolos: false, numeros: false })
    check('sin símbolos ni cifras, solo letras', /^[A-Za-z]{40}$/.test(sin.valor))
    const corta = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'aleatoria', largo: 2 })
    equal('el largo no baja de 8', corta.valor.length, 8)

    const m = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'memorable', palabras: 5, separador: 'guion', mayusculas: true, conTildes: false })
    const partes = m.valor.split('-')
    equal('memorable de cinco palabras', partes.length, 5)
    check('cada una con mayúscula', partes.every((p) => /^[A-Z]/.test(p)))
    check('sin tildes ni eñes', !/[áéíóúñü]/i.test(m.valor))
    equal('55 bits justos', Math.round(m.bits), 55)
    const mn = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'memorable', palabras: 4, separador: 'numeros', mayusculas: false })
    check('con cifras entre palabras', /^[a-zñáéíóú]+\d[a-zñáéíóú]+\d[a-zñáéíóú]+\d[a-zñáéíóú]+$/.test(mn.valor), mn.valor)
    check('que suman sus bits', Math.abs(mn.bits - (44 + 3 * Math.log2(10))) < 0.01)
    const p = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'pin', digitos: 6 })
    check('PIN de seis cifras', /^\d{6}$/.test(p.valor))
    equal('llana quita tildes y eñes', llana('Ñandú camión'), 'Nandu camion')
    equal('trocear separa cifras y símbolos', trocear('ab12-#c').map((t) => t.clase).join(','), 'letra,cifra,simbolo,letra')
    equal('la lista tiene 2.048 palabras', PALABRAS.length, 2048)
    equal('todas distintas sin tildes', new Set(PALABRAS.map(llana)).size, 2048)
  }

  /* ================================================================ */
  section('Fortaleza')
  {
    equal('«hola» es muy débil', fortaleza('hola').nivel, 0)
    equal('«123456» es muy débil', fortaleza('123456').nivel, 0)
    check('«Barcelona2024!» no pasa de débil', fortaleza('Barcelona2024!').nivel <= 1, JSON.stringify(fortaleza('Barcelona2024!')))
    check('«aaaaaaaaaaaaaa» es débil', fortaleza('aaaaaaaaaaaaaa').nivel <= 1)
    check('«qwertyuiop123» es débil', fortaleza('qwertyuiop123').nivel <= 1)
    const gen = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'aleatoria', largo: 20 }).valor
    equal('una aleatoria de 20 es excelente', fortaleza(gen).nivel, 4)
    const mem = generar({ ...OPCIONES_POR_DEFECTO, tipo: 'memorable', palabras: 5 }).valor
    check('cinco palabras son al menos buenas', fortaleza(mem).nivel >= 3, `${mem} → ${JSON.stringify(fortaleza(mem))}`)
    equal('vacía, cero', fortaleza('').bits, 0)
  }

  /* ================================================================ */
  section('Códigos de un solo uso (RFC 6238)')
  {
    const s1 = new TextEncoder().encode('12345678901234567890')
    const s256 = new TextEncoder().encode('12345678901234567890123456789012')
    const s512 = new TextEncoder().encode('1234567890123456789012345678901234567890123456789012345678901234')
    const t = (secreto: Uint8Array, alg: 'SHA-1' | 'SHA-256' | 'SHA-512', seg: number): Promise<string> =>
      hotp({ secreto, algoritmo: alg, digitos: 8 }, Math.floor(seg / 30))
    equal('SHA-1 en t=59', await t(s1, 'SHA-1', 59), '94287082')
    equal('SHA-1 en t=1111111109', await t(s1, 'SHA-1', 1111111109), '07081804')
    equal('SHA-1 en t=1234567890', await t(s1, 'SHA-1', 1234567890), '89005924')
    equal('SHA-256 en t=59', await t(s256, 'SHA-256', 59), '46119246')
    equal('SHA-512 en t=59', await t(s512, 'SHA-512', 59), '90693936')
    equal('SHA-1 en t=20000000000', await t(s1, 'SHA-1', 20000000000), '65353130')

    const b32 = bytesABase32(s1)
    equal('base32 de ida', b32, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    equal('y de vuelta', new TextDecoder().decode(base32ABytes(b32.toLowerCase().replace(/(.{4})/g, '$1 '))!), '12345678901234567890')
    check('base32 con basura no vale', base32ABytes('HOLA!!') === null)

    const cfg = leerTotp(`otpauth://totp/Ejemplo:yo%40correo.es?secret=${b32}&issuer=Ejemplo&digits=8&algorithm=SHA1&period=30`)
    check('lee la dirección otpauth', cfg != null && cfg.digitos === 8 && cfg.emisor === 'Ejemplo' && cfg.cuenta === 'yo@correo.es')
    equal('y calcula el mismo código', await codigoTotp(cfg!, 59_000), '94287082')
    check('el secreto suelto también vale', leerTotp('JBSWY3DPEHPK3PXP')?.digitos === 6)
    check('lo que no es un secreto no vale', leerTotp('esto no es') === null)
    equal('quedan 30 s al empezar el periodo', segundosRestantes({ periodo: 30 }, 60_000), 30)
    equal('y 1 al final', segundosRestantes({ periodo: 30 }, 89_000), 1)
    equal('se escribe en dos grupos', formatearCodigo('123456'), '123 456')
  }

  /* ================================================================ */
  section('Webs y fechas')
  {
    equal('le pone https', normalizarWeb('google.com'), 'https://google.com/')
    equal('no abre javascript:', normalizarWeb('javascript:alert(1)'), null)
    equal('no abre file:', normalizarWeb('file:///C:/Windows'), null)
    equal('el dominio sin www', dominioDe('https://www.ejemplo.es/entrar?x=1'), 'ejemplo.es')
    check('una web en http:// es sin cifrar', esSinCifrar('http://ejemplo.com'))
    check('el router de casa no', !esSinCifrar('http://192.168.1.1'))
    check('ni localhost', !esSinCifrar('http://localhost:3000'))
    equal('el mismo dominio, el mismo color', colorDe('google.com'), colorDe('GOOGLE.com'))
    equal('la inicial salta signos', inicialDe('  ¡hola!'), 'H')

    const marzo = finDeValidez('2027-03')
    check('mes y año valen hasta el último día', marzo?.getDate() === 31 && marzo.getMonth() === 2)
    equal('«03/27» es marzo de 2027', finDeValidez('03/27')?.getFullYear(), 2027)
    equal('el 30 de febrero no existe', finDeValidez('2026-02-30'), null)
    equal('«15/08/2030» se entiende', finDeValidez('15/08/2030')?.getMonth(), 7)
    equal('se enseña como mes/año', mostrarFecha('2027-03', 'mesAnio'), '03/2027')
    equal('y la fecha en largo', mostrarFecha('2027-03-05', 'fecha'), '5 de marzo de 2027')
  }

  /* ================================================================ */
  section('Auto-tecleo: nombre del programa')
  {
    equal('quita la carpeta y la extensión', nombrePrograma('C:\\Program Files\\Battle.net\\Battle.net.exe'), 'Battle.net')
    equal('con barras normales también', nombrePrograma('/usr/bin/algo.exe'), 'algo')
    equal('sin carpeta, igual', nombrePrograma('Steam.exe'), 'Steam')
    equal('mayúsculas y minúsculas de la extensión', nombrePrograma('Juego.EXE'), 'Juego')
    equal('sin ruta, cadena vacía', nombrePrograma(''), '')
  }

  /* ================================================================ */
  section('CSV')
  {
    const filas = [['a', 'b,c', 'd"e'], ['línea\ncon salto', '', ' espacio ']]
    const texto = escribirCsv(filas)
    equal('ida y vuelta', JSON.stringify(leerCsv(texto)), JSON.stringify(filas))
    equal('la marca de Excel no cuenta', leerCsv('\ufeffx,y\n1,2')[0][0], 'x')
    equal('las líneas vacías se saltan', leerCsv('a\n\n\nb\n').length, 2)
  }

  /* ================================================================ */
  section('Importar')
  {
    const chrome = leerExportacion('name,url,username,password,note\nGoogle,https://accounts.google.com/,yo@gmail.com,s3creta,nota\n,https://x.com,,,\n')
    equal('Opera/Chrome: se reconoce', chrome.formato, 'chromium')
    equal('y salta las filas vacías', chrome.elementos.length, 1)
    equal('usuario en su campo', usuarioDe(chrome.elementos[0]), 'yo@gmail.com')
    equal('contraseña en el suyo', contrasenaDe(chrome.elementos[0]), 's3creta')
    equal('la nota', chrome.elementos[0].notas, 'nota')
    check('y lo dice', chrome.avisos.some((a) => /1 fila vacía/.test(a)))

    const ff = leerExportacion('"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://www.ejemplo.es","ana","pw1",,"https://www.ejemplo.es","{1}","1","1","1"\n')
    equal('Firefox: se reconoce', ff.formato, 'firefox')
    equal('y el título sale de la web', ff.elementos[0].titulo, 'ejemplo.es')

    const bw = leerExportacion('folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nTrabajo,1,login,GitHub,,"PIN: 1234",0,"https://github.com,https://gist.github.com",dev,pw,JBSWY3DPEHPK3PXP\n,,note,Nota,texto,,0,,,,\n')
    equal('Bitwarden CSV: se reconoce', bw.formato, 'bitwarden-csv')
    check('con sus dos webs', bw.elementos[0].webs.length === 2)
    check('favorito y etiqueta', bw.elementos[0].favorito && bw.elementos[0].etiquetas[0] === 'Trabajo')
    check('el código de un solo uso', bw.elementos[0].secciones[0].campos.some((c) => c.tipo === 'totp'))
    check('los campos propios, en «Otros datos»', bw.elementos[0].secciones[1]?.campos[0]?.etiqueta === 'PIN')
    equal('la nota es nota', bw.elementos[1].categoria, 'nota')

    const bwj = leerExportacion(JSON.stringify({
      encrypted: false,
      folders: [{ id: 'f1', name: 'Casa' }],
      items: [
        { type: 3, name: 'Visa', folderId: 'f1', card: { cardholderName: 'Ana', number: '4111111111114242', expMonth: '3', expYear: '2027', code: '123', brand: 'Visa' } },
        { type: 4, name: 'Yo', identity: { firstName: 'Ana', lastName: 'Pérez', city: 'Madrid', company: 'ACME' } },
        { type: 99, name: 'raro' }
      ]
    }))
    equal('Bitwarden JSON: la tarjeta', bwj.elementos[0].categoria, 'tarjeta')
    equal('su caducidad como mes y año', bwj.elementos[0].secciones[0].campos.find((c) => c.clave === 'caducidad')?.valor, '2027-03')
    equal('su subtítulo', subtituloDe('tarjeta', bwj.elementos[0]), '•••• 4242')
    equal('la identidad', bwj.elementos[1].categoria, 'identidad')
    check('lo que no tiene sitio no se pierde', bwj.elementos[1].secciones[1]?.campos.some((c) => c.valor === 'ACME'))
    check('y avisa de lo que se salta', bwj.avisos.length === 1)
    throws('la exportación cifrada de Bitwarden se explica', () => leerExportacion('{"encrypted":true,"items":[]}'), /cifrada/)

    const op = leerExportacion('Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nBanco,https://banco.es,ana,pw,,true,false,"dinero;casa",\n')
    equal('1Password CSV: se reconoce', op.formato, '1password-csv')
    equal('con sus etiquetas', op.elementos[0].etiquetas.join('|'), 'dinero|casa')

    const kp = leerExportacion('"Group","Title","Username","Password","URL","Notes","TOTP","Icon","Last Modified","Created"\n"Root/Correo","Gmail","ana","pw","https://mail.google.com","","","0","",""\n')
    equal('KeePassXC: se reconoce', kp.formato, 'keepass')
    equal('el grupo pasa a etiqueta', kp.elementos[0].etiquetas[0], 'Correo')

    const lp = leerExportacion('url,username,password,totp,extra,name,grouping,fav\nhttp://sn,,,,"texto secreto",Nota LP,Personal,0\nhttps://x.es,ana,pw,,,X,,1\n')
    equal('LastPass: se reconoce', lp.formato, 'lastpass')
    equal('su nota segura es nota', lp.elementos[0].categoria, 'nota')
    check('y avisa de su filtración', lp.avisos.some((a) => /2022/.test(a)))

    throws('un CSV cualquiera no se reconoce', () => leerExportacion('a,b,c\n1,2,3\n'), /No reconozco/)

    const pux = desde1pux({
      accounts: [{
        vaults: [{
          attrs: { name: 'Personal' },
          items: [
            {
              categoryUuid: '001', favIndex: 1, state: 'active',
              overview: { title: 'Correo', url: 'https://mail.es', tags: ['correo'] },
              details: {
                loginFields: [{ designation: 'username', value: 'ana' }, { designation: 'password', value: 'pw' }],
                notesPlain: 'nota',
                sections: [{ title: '', fields: [{ id: 'TOTP_1', title: 'otp', value: { totp: 'JBSWY3DPEHPK3PXP' } }, { id: 'pregunta', title: 'Pregunta', value: { concealed: 'rojo' } }] }]
              }
            },
            {
              categoryUuid: '002', state: 'archived',
              overview: { title: 'Visa' },
              details: { sections: [{ fields: [{ id: 'ccnum', value: { creditCardNumber: '4111111111111111' } }, { id: 'expiry', value: { monthYear: 202703 } }, { id: 'cvv', value: { concealed: '123' } }] }] }
            },
            { categoryUuid: '006', overview: { title: 'Escritura' }, details: { documentAttributes: { fileName: 'casa.pdf', documentId: 'abc' } } },
            { categoryUuid: '999', overview: { title: '?' } },
            { categoryUuid: '001', state: 'trashed', overview: { title: 'Borrado' } }
          ]
        }]
      }]
    })
    equal('.1pux: tres elementos (ni la papelera ni lo desconocido)', pux.elementos.length, 3)
    check('el login con su código', pux.elementos[0].secciones[0].campos.some((c) => c.tipo === 'totp'))
    check('el campo oculto propio, en otros datos y oculto', pux.elementos[0].secciones[1]?.campos[0]?.tipo === 'oculto')
    check('el favorito', pux.elementos[0].favorito)
    equal('la tarjeta, con su caducidad', pux.elementos[1].secciones[0].campos.find((c) => c.clave === 'caducidad')?.valor, '2027-03')
    check('archivada', pux.elementos[1].archivado)
    equal('el documento trae su adjunto', pux.elementos[2].adjuntos?.[0].ruta, 'files/abc__casa.pdf')
  }

  /* ================================================================ */
  section('Zip')
  {
    const zip = hacerZip({ 'export.data': '{"hola":"qué tal"}', 'files/a.txt': 'contenido' })
    const entradas = leerZip(zip)
    equal('lee las dos entradas', entradas.size, 2)
    equal('y descomprime', entradas.get('export.data')!.leer().toString('utf8'), '{"hola":"qué tal"}')
    throws('lo que no es zip lo dice', () => leerZip(Buffer.from('no soy un zip, lo siento mucho de verdad')), /no es un .zip/)
  }

  /* ================================================================ */
  section('Cifrado')
  {
    const k = Buffer.alloc(32, 7)
    const sobre = sellar(k, 'secreto', 'elemento:1:detalle')
    equal('se abre con su clave y su contexto', abrir(k, sobre, 'elemento:1:detalle').toString(), 'secreto')
    check('dos sobres del mismo texto no se parecen', !sellar(k, 'secreto', 'x').equals(sellar(k, 'secreto', 'x')))
    throws('en otra fila no se abre', () => abrir(k, sobre, 'elemento:2:detalle'), ErrorDescifrado)
    const tocado = Buffer.from(sobre)
    tocado[20] ^= 1
    throws('un bit tocado y no se abre', () => abrir(k, tocado, 'elemento:1:detalle'), ErrorDescifrado)
    throws('con otra clave tampoco', () => abrir(Buffer.alloc(32, 8), sobre, 'elemento:1:detalle'), ErrorDescifrado)

    const kdf = { ...KDF_POR_DEFECTO, N: 2 ** 10, sal: Buffer.alloc(16, 1).toString('base64') }
    const a1 = derivarClaveDesbloqueo('contraseña larga', 'SECRETO', 'ABCDEF', kdf)
    const a2 = derivarClaveDesbloqueo('  contraseña larga  ', 'SECRETO', 'ABCDEF', kdf)
    check('los espacios de los extremos no cuentan', a1.equals(a2))
    const nfc = derivarClaveDesbloqueo('año'.normalize('NFC'), 'S', 'ABCDEF', kdf)
    const nfd = derivarClaveDesbloqueo('año'.normalize('NFD'), 'S', 'ABCDEF', kdf)
    check('la ñ da lo mismo venga como venga', nfc.equals(nfd))
    check('otra clave secreta, otra llave', !a1.equals(derivarClaveDesbloqueo('contraseña larga', 'OTRO', 'ABCDEF', kdf)))
    check('otra cuenta, otra llave', !a1.equals(derivarClaveDesbloqueo('contraseña larga', 'SECRETO', 'ZZZZZZ', kdf)))
    const t0 = Date.now()
    derivarClaveDesbloqueo('x'.repeat(12), 'S', 'ABCDEF', { ...KDF_POR_DEFECTO, sal: kdf.sal })
    const ms = Date.now() - t0
    check(`scrypt de fábrica tarda lo suyo (${ms} ms)`, ms > 50 && ms < 5000)
  }

  /* ================================================================ */
  section('Caja fuerte')
  {
    const dir = carpetaTemporal()
    const caja = new CajaFuerte(dir, { N: 2 ** 10 })
    const clave = nuevaClaveSecreta(nuevoIdCuenta())
    check('al principio no hay caja', !caja.existe())
    throws('una contraseña corta no vale', () => caja.crear('corta', clave), /al menos 10/)
    caja.crear('una contraseña bastante larga', clave)
    check('creada y abierta', caja.existe() && caja.abierta())
    equal('con su identificador', caja.idCuenta(), clave.idCuenta)
    const bovedas = caja.bovedas()
    equal('nace con la caja «Personal»', bovedas.map((b) => b.nombre).join(), 'Personal')
    const personal = bovedas[0].id

    const e1 = caja.guardar(login(personal, 'Banco Santander', 'ana.perez', 'Z9#pQ2!vL7@x', 'https://www.bancosantander.es'))
    equal('se guarda y se lista', caja.listar().length, 1)
    equal('con su subtítulo', caja.listar()[0].subtitulo, 'ana.perez')
    equal('y se vuelve a abrir igual', contrasenaDe(caja.obtener(e1.id)), 'Z9#pQ2!vL7@x')

    // Que en el archivo no haya nada en claro.
    caja.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const bruto = readFileSync(join(dir, 'clac.db'))
    check('el título no está en claro en el archivo', !bruto.includes(Buffer.from('Santander')))
    check('ni el usuario', !bruto.includes(Buffer.from('ana.perez')))
    check('ni la contraseña', !bruto.includes(Buffer.from('Z9#pQ2!vL7@x')))
    check('ni el nombre de la caja', !bruto.includes(Buffer.from('Personal')))

    caja.bloquear()
    check('bloqueada, no enseña nada', !caja.abierta())
    throws('bloqueada, listar falla', () => caja.listar(), ErrorBloqueada)
    throws('con otra contraseña no abre', () => caja.desbloquear('una contraseña bastante largA', clave.secreto), ErrorContrasena)
    throws('con otra clave secreta tampoco', () => caja.desbloquear('una contraseña bastante larga', nuevaClaveSecreta(clave.idCuenta).secreto), ErrorContrasena)
    caja.desbloquear('una contraseña bastante larga', clave.secreto)
    equal('con las dos, abre y está todo', caja.listar()[0].titulo, 'Banco Santander')

    // Lo que usa Windows Hello: la clave de la cuenta guardada al bloquear.
    const guardada = caja.copiaClaveCuenta()
    caja.bloquear()
    check('la copia sobrevive al bloqueo', guardada.some((b) => b !== 0))
    caja.desbloquearConClaveCuenta(guardada)
    guardada.fill(0)
    equal('con la clave de la cuenta abre sin contraseña', caja.listar()[0].titulo, 'Banco Santander')
    check('y borrar la de fuera no cierra la caja', caja.abierta() && caja.obtener(caja.listar()[0].id).titulo === 'Banco Santander')
    caja.bloquear()
    throws('con otra clave no abre', () => caja.desbloquearConClaveCuenta(Buffer.alloc(32, 7)), ErrorContrasena)
    check('y se queda bloqueada', !caja.abierta())
    caja.desbloquear('una contraseña bastante larga', clave.secreto)

    // Historial
    const editado = caja.guardar({ ...caja.obtener(e1.id), titulo: 'Santander' })
    equal('editar deja versión', caja.historial(e1.id).length, 1)
    equal('con lo de antes', caja.historial(e1.id)[0].titulo, 'Banco Santander')
    equal('guardar sin cambiar nada no deja versión', (caja.guardar(caja.obtener(e1.id)), caja.historial(e1.id).length), 1)
    equal('ni cambia la fecha', caja.obtener(e1.id).modificado, editado.modificado)
    const restaurado = caja.restaurarVersion(e1.id, caja.historial(e1.id)[0].id)
    equal('restaurar devuelve lo de antes', restaurado.titulo, 'Banco Santander')
    equal('y guarda lo que había', caja.historial(e1.id).length, 2)
    for (let i = 0; i < 25; i++) caja.guardar({ ...caja.obtener(e1.id), notas: `v${i}` })
    equal('se quedan veinte versiones', caja.historial(e1.id).length, 20)
    equal('las últimas', caja.historial(e1.id)[0].detalle.notas, 'v23')

    // Adjuntos y cajas fuertes
    const adj = caja.anadirAdjunto(e1.id, 'contrato.pdf', 'application/pdf', Buffer.from('%PDF-1.4 hola'))
    equal('el adjunto cuenta en la lista', caja.listar()[0].adjuntos, 1)
    throws('uno de más de 50 MB no', () => caja.anadirAdjunto(e1.id, 'enorme.bin', 'x', Buffer.alloc(50 * 1024 * 1024 + 1)), /50 MB/)
    const trabajo = caja.guardarBoveda({ nombre: 'Trabajo', descripcion: '', icono: 'briefcase', color: '#1f8a5b' })
    throws('dos cajas con el mismo nombre no', () => caja.guardarBoveda({ nombre: 'trabajo', descripcion: '', icono: 'vault', color: '#000' }), /Ya hay/)
    caja.mover([e1.id], trabajo.id)
    const movido = caja.obtener(e1.id)
    equal('movido a Trabajo', movido.bovedaId, trabajo.id)
    equal('se sigue abriendo', contrasenaDe(movido), 'Z9#pQ2!vL7@x')
    equal('su historial también', caja.historial(e1.id).length, 20)
    equal('y su adjunto', caja.leerAdjunto(adj.id).datos.toString(), '%PDF-1.4 hola')
    throws('una caja con cosas no se borra', () => caja.eliminarBoveda(trabajo.id), /Tiene 1 elemento/)
    caja.mover([e1.id], personal)
    caja.eliminarBoveda(trabajo.id)
    equal('vacía sí', caja.bovedas().length, 1)
    throws('la última nunca', () => caja.eliminarBoveda(personal), /única/)

    const copia = caja.duplicar(e1.id)
    equal('duplicar copia también el adjunto', copia.adjuntosInfo.length, 1)
    equal('con «(copia)» detrás', copia.titulo, 'Banco Santander (copia)')

    // Papelera
    caja.cambiarEstado([copia.id], 'archivado')
    equal('archivado', caja.obtener(copia.id).estado, 'archivado')
    equal('borrar para siempre solo desde la papelera', caja.eliminarDefinitivamente([copia.id]), 0)
    caja.cambiarEstado([copia.id], 'eliminado')
    check('a la papelera con fecha', caja.obtener(copia.id).eliminadoEn != null)
    equal('a los 29 días sigue', caja.purgarPapelera(new Date(Date.now() + 29 * 86_400_000)), 0)
    equal('a los 31 se va', caja.purgarPapelera(new Date(Date.now() + 31 * 86_400_000)), 1)
    equal('con su adjunto', (caja.db.prepare('SELECT COUNT(*) AS n FROM adjuntos').get() as { n: number }).n, 1)
    throws('obtener uno purgado falla', () => caja.obtener(copia.id), /Ese elemento ya no existe/)

    // Contraseña maestra
    check('comprobar la contraseña', caja.comprobarContrasena('una contraseña bastante larga', clave.secreto))
    check('y rechazar la mala', !caja.comprobarContrasena('otra cosa cualquiera', clave.secreto))
    caja.cambiarContrasena('una contraseña bastante larga', 'la contraseña nueva de verdad', clave.secreto)
    caja.bloquear()
    throws('la vieja ya no abre', () => caja.desbloquear('una contraseña bastante larga', clave.secreto), ErrorContrasena)
    caja.desbloquear('la contraseña nueva de verdad', clave.secreto)
    equal('la nueva sí, y está todo', contrasenaDe(caja.obtener(e1.id)), 'Z9#pQ2!vL7@x')

    // Datos de la cuenta
    caja.guardarDatosCuenta({ filtradasRevisadasEn: '2026-09-13T10:00:00.000Z', filtraciones: { x: { modificado: 'm', veces: 3 } } })
    equal('los datos de la cuenta se guardan cifrados', caja.datosCuenta().filtraciones.x.veces, 3)

    // Importar dos veces
    const imp = leerExportacion('name,url,username,password\nA,https://a.es,u1,p1\nB,https://b.es,u2,p2\n')
    equal('vista previa: nada repetido', caja.contarRepetidos(imp.elementos), 0)
    const r1 = caja.importar(imp.elementos, personal)
    equal('importa dos', r1.nuevos, 2)
    const r2 = caja.importar(leerExportacion('name,url,username,password\nA,https://a.es,u1,p1\nB,https://b.es,u2,p2\n').elementos, personal)
    equal('la segunda vez, ninguno', r2.nuevos, 0)
    equal('y dice que ya estaban', r2.repetidos, 2)
    const conArchivado = caja.importar([{ ...leerExportacion('name,url,username,password\nC,https://c.es,u3,p3\n').elementos[0], archivado: true }], personal)
    equal('lo archivado entra archivado', conArchivado.nuevos, 1)
    check('y lo está', caja.listar().some((e) => e.titulo === 'C' && e.estado === 'archivado'))

    // Una fila con el sobre de otra no se abre, y no tumba al resto
    const [a, b] = caja.listar().filter((e) => e.titulo === 'A' || e.titulo === 'B')
    const sobreA = (caja.db.prepare('SELECT resumen FROM elementos WHERE id = ?').get(a.id) as { resumen: Uint8Array }).resumen
    caja.db.prepare('UPDATE elementos SET resumen = ? WHERE id = ?').run(sobreA, b.id)
    caja.bloquear()
    caja.desbloquear('la contraseña nueva de verdad', clave.secreto)
    equal('el cambiado se detecta', caja.danados(), 1)
    check('y los demás abren', caja.listar().some((e) => e.id === a.id))

    // Copias
    const rutaCopia = hacerCopia(caja.db, dir)
    equal('la copia es una caja de la misma cuenta', CajaFuerte.examinar(rutaCopia).idCuenta, clave.idCuenta)
    equal('y abre con lo suyo', CajaFuerte.examinar(rutaCopia, 'la contraseña nueva de verdad', clave.secreto).abre, true)
    equal('y no con otra cosa', CajaFuerte.examinar(rutaCopia, 'mal', clave.secreto).abre, false)
    const basura = join(dir, 'basura.db')
    writeFileSync(basura, 'no soy una base de datos')
    throws('un archivo cualquiera no es una caja', () => CajaFuerte.examinar(basura), /no es una caja fuerte/)

    // La copia fuera del ordenador: otra carpeta (OneDrive), con las diez últimas.
    const fuera = join(carpetaTemporal(), 'OneDrive', 'CLAC')
    const ajeno = join(fuera, '..', 'mis-fotos.txt')
    const cosasSuyas = join(fuera, 'notas.txt')
    fs_mkdir(fuera)
    writeFileSync(ajeno, 'mío')
    writeFileSync(cosasSuyas, 'mío también')
    for (let i = 0; i < 11; i++) writeFileSync(join(fuera, `clac-2020-01-01T00-00-${String(i).padStart(2, '0')}.db`), 'vieja')
    const enNube = copiarEnCarpeta(caja.db, fuera, 10)
    const quedan = readdirSync(fuera).filter((x) => /^clac-.*.db$/.test(x))
    equal('en la otra carpeta se quedan las diez últimas', quedan.length, 10)
    check('las más viejas se van', !quedan.includes('clac-2020-01-01T00-00-00.db') && !quedan.includes('clac-2020-01-01T00-00-01.db'))
    check('y lo demás que haya en la carpeta no se toca', readFileSync(cosasSuyas, 'utf8') === 'mío también' && readFileSync(ajeno, 'utf8') === 'mío')
    equal('la copia de fuera abre con lo suyo', CajaFuerte.examinar(enNube, 'la contraseña nueva de verdad', clave.secreto).abre, true)
    check('y va cifrada: no lleva nada en claro', !readFileSync(enNube).includes(Buffer.from('Banco')))

    // Exportar e importar de vuelta
    const todo = caja.todosConDetalle()
    const json = exportarJson(todo, caja.bovedas())
    const vuelta = leerExportacion(json)
    equal('lo exportado en JSON se vuelve a leer', vuelta.formato, 'clac')
    equal('entero (sin la papelera)', vuelta.elementos.length, todo.filter((x) => x.elemento.estado !== 'eliminado').length)
    const csv = exportarCsv(todo, caja.bovedas())
    check('el CSV lleva la cabecera de Bitwarden', csv.startsWith('folder,favorite,type,name,notes,fields'))
    equal('y Bitwarden CSV se reconoce', leerExportacion(csv).formato, 'bitwarden-csv')

    // Ajustes
    equal('los ajustes nacen con los de fábrica', leerAjustes(caja.db).portapapelesSegundos, 90)
    const aj = guardarAjustes(caja.db, { portapapelesSegundos: 9999, palette: 'ghost' })
    equal('se acotan', aj.portapapelesSegundos, 600)
    equal('y la paleta vale', leerAjustes(caja.db).palette, 'ghost')
    equal('una paleta inventada vuelve a Grafito', guardarAjustes(caja.db, { palette: 'nada' as never }).palette, 'grafito')

    caja.cerrar()

    // La misma caja, abierta de nuevo desde el archivo: con los parámetros de fábrica
    const otra = new CajaFuerte(dir)
    otra.desbloquear('la contraseña nueva de verdad', clave.secreto)
    // Santander, A y C; B es el que se estropeó a propósito más arriba.
    equal('reabierta desde el disco, está todo', otra.listar().length, 3)
    equal('y el estropeado sigue sin abrir', otra.danados(), 1)
    otra.cerrar()
  }

  /* ================================================================ */
  section('Watchtower')
  {
    const hoy = new Date(2026, 8, 13)
    const hacer = (id: string, categoriaId: ElementoLista['categoria'], secciones: Seccion[], extra: Partial<ElementoLista> = {}): { elemento: ElementoLista; detalle: Detalle } => ({
      elemento: {
        id, bovedaId: 'b', estado: 'activo', creado: '', modificado: 'm1', usado: null, usos: 0, adjuntos: 0, eliminadoEn: null,
        titulo: id, categoria: categoriaId, subtitulo: '', webs: [], etiquetas: [], favorito: false, tieneTotp: false, ...extra
      },
      detalle: { secciones, notas: '' }
    })
    const conCampos = (categoriaId: ElementoLista['categoria'], valores: Record<string, string>): Seccion[] => {
      const s = seccionesDePlantilla(categoriaId)
      for (const c of s[0].campos) if (c.clave && valores[c.clave] != null) c.valor = valores[c.clave]
      return s
    }
    const lista = [
      hacer('debil', 'login', conCampos('login', { usuario: 'a', contrasena: 'hola' })),
      hacer('rep1', 'login', conCampos('login', { usuario: 'b', contrasena: 'Z9#pQ2!vL7@xY' })),
      hacer('rep2', 'login', conCampos('login', { usuario: 'c', contrasena: 'Z9#pQ2!vL7@xY' })),
      hacer('http', 'login', conCampos('login', { usuario: 'd', contrasena: 'K3$uW8^rT1&m' }), { webs: ['http://tienda.es'] }),
      hacer('tarjeta', 'tarjeta', conCampos('tarjeta', { caducidad: '2026-10' })),
      hacer('dni', 'dni', conCampos('dni', { caducidad: '2026-01-01' })),
      hacer('filtrada', 'login', conCampos('login', { usuario: 'e', contrasena: 'P7!kq9#Lm2$w' }), { modificado: 'm2' }),
      hacer('vieja', 'login', conCampos('login', { usuario: 'f', contrasena: 'R4@ht6*Np8!z' }), { modificado: 'm3' }),
      hacer('archivada', 'login', conCampos('login', { usuario: 'g', contrasena: 'hola' }), { estado: 'archivado' })
    ]
    const inf = revisar(lista, { filtrada: { modificado: 'm2', veces: 12345 }, vieja: { modificado: 'antes', veces: 5 } }, '2026-09-01', hoy)
    const de = (tipo: string): string[] => inf.grupos.find((g) => g.tipo === tipo)?.elementos.map((e) => e.id) ?? []
    equal('débil', de('debil').join(), 'debil')
    equal('repetidas, las dos', de('repetida').join(), 'rep1,rep2')
    equal('sin cifrar', de('sinCifrar').join(), 'http')
    equal('caduca pronto', de('caduca').join(), 'tarjeta')
    equal('caducada', de('caducada').join(), 'dni')
    equal('filtrada, solo si no ha cambiado desde que se miró', de('filtrada').join(), 'filtrada')
    // En castellano los miles llevan punto desde cinco cifras: 1234 va sin él.
    check('con las veces escritas en castellano', /12\.345 veces/.test(inf.grupos.find((g) => g.tipo === 'filtrada')!.elementos[0].nota!))
    equal('lo archivado no se revisa', inf.revisados, 8)
    equal('puntuación: 1 de 8 limpio', inf.puntuacion, 13)
    equal('la filtrada va primero', inf.grupos[0].tipo, 'filtrada')
    const dup = revisar([hacer('x1', 'nota', [], { titulo: 'Igual' }), hacer('x2', 'nota', [], { titulo: 'Igual' })], {}, null, hoy)
    equal('dos notas idénticas son duplicados', dup.grupos[0]?.tipo, 'duplicado')
    equal('una caja vacía saca un 100', revisar([], {}, null, hoy).puntuacion, 100)
  }

  /* ================================================================ */
  section('Categorías')
  {
    equal('veintidós categorías', CATEGORIAS.length, 22)
    equal('sin ids repetidos', new Set(CATEGORIAS.map((c) => c.id)).size, 22)
    check('ninguna repite clave de campo', CATEGORIAS.every((c) => new Set(c.campos.map((f) => f.clave)).size === c.campos.length))
    const iban = conValores('banco', { iban: 'ES9121000418450200051332' })
    equal('el IBAN se resume', subtituloDe('banco', iban), 'ES91 •••• 1332')
    equal('una categoría desconocida cae en login', categoria('nada' as never).id, 'login')
  }

  /* ================================================================ */
  section('SSH y kit')
  {
    const par = generarClaveSsh('ana@casa')
    check('pública en formato OpenSSH', /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA[A-Za-z0-9+/]+=* ana@casa$/.test(par.publica), par.publica)
    check('privada entre sus marcas', par.privada.startsWith('-----BEGIN OPENSSH PRIVATE KEY-----\n') && par.privada.trimEnd().endsWith('-----END OPENSSH PRIVATE KEY-----'))
    const cuerpo = Buffer.from(par.privada.split('\n').slice(1, -2).join(''), 'base64')
    equal('con la cabecera de OpenSSH', cuerpo.subarray(0, 15).toString('binary'), 'openssh-key-v1\0')
    const blob = Buffer.from(par.publica.split(' ')[1], 'base64')
    check('la pública va dentro de la privada', cuerpo.includes(blob))
    check('huella SHA256', /^SHA256:[A-Za-z0-9+/]{43}$/.test(par.huella))

    const html = construirKitHtml({
      clave: nuevaClaveSecreta('ABCDEF'),
      carpeta: 'C:\\Users\\<ana>\\AppData\\Roaming\\CLAC',
      creada: new Date(2026, 8, 13),
      icono: 'data:image/png;base64,'
    })
    check('el kit lleva la clave', html.includes('ABCDEF') && html.includes('C1'))
    check('y escapa lo que se cuela', html.includes('&lt;ana&gt;') && !html.includes('<ana>'))
    check('con la fecha en castellano', html.includes('13 de septiembre de 2026'))
  }

  /* ================================================================ */
  section('Navegador')
  {
    equal('el dominio base de un subdominio', dominioBase('https://accounts.google.com/signin'), 'google.com')
    equal('con sufijo de dos piezas', dominioBase('https://www.bbc.co.uk'), 'bbc.co.uk')
    equal('y los .com.es', dominioBase('tienda.ejemplo.com.es'), 'ejemplo.com.es')
    equal('una IP se queda entera', dominioBase('http://192.168.1.1/admin'), '192.168.1.1')
    check('una web falsa no es la del banco', dominioBase('https://santander.es.acceso-seguro.com') !== dominioBase('https://www.santander.es'))

    const dir = carpetaTemporal()
    const caja = new CajaFuerte(dir, { N: 2 ** 10 })
    const clave = nuevaClaveSecreta(nuevoIdCuenta())
    caja.crear('una contraseña bastante larga', clave)
    const personal = caja.bovedas()[0].id
    const g = caja.guardar(login(personal, 'Google', 'ana@gmail.com', 'Pw-google-1', 'https://accounts.google.com'))
    caja.guardar(login(personal, 'Amazon', 'ana@gmail.com', 'Pw-amazon-1', 'https://www.amazon.es'))
    const conCodigo = caja.guardar(login(personal, 'GitHub', 'ana-dev', 'Pw-gh-1', 'https://github.com'))
    const secc = conCodigo.secciones.map((s, i) => (i ? s : { ...s, campos: [...s.campos, { id: 'otp', etiqueta: 'Código', tipo: 'totp' as const, valor: 'JBSWY3DPEHPK3PXP' }] }))
    caja.guardar({ ...conCodigo, secciones: secc })
    // GitHub es lo que más se usa; Amazon, nada.
    for (let i = 0; i < 3; i++) caja.anotarUso(conCodigo.id)
    for (let i = 0; i < 8; i++) caja.guardar(login(personal, `Relleno ${i}`, 'x', `Pw-relleno-${i}`, `https://relleno${i}.es`))
    for (let i = 0; i < 8; i++) caja.anotarUso(caja.listar().find((e) => e.titulo === `Relleno ${i}`)!.id)

    let estado: 'abierta' | 'bloqueada' = 'abierta'
    const copiado: string[] = []
    const abiertos: string[] = []
    let cambios = 0
    const piezas: Piezas = {
      caja: () => caja,
      estado: () => estado,
      ajustes: () => leerAjustes(caja.db),
      version: '9.9.9',
      desbloquear: (pw) => {
        caja.desbloquear(pw, clave.secreto)
        estado = 'abierta'
      },
      helloListo: () => true,
      desbloquearHello: async () => undefined,
      copiar: async (t) => {
        copiado.push(t)
        return { segundos: 90 }
      },
      abrirElemento: (id) => abiertos.push(id),
      alCambiar: () => cambios++
    }

    const est = await atender({ id: 1, tipo: 'estado' }, piezas)
    check('el estado dice la sesión, el tema y la versión', est.ok && (est.datos as { sesion: string; version: string }).version === '9.9.9')

    const enMail = await atender({ id: 2, tipo: 'buscar', url: 'https://mail.google.com/inbox', consulta: '' }, piezas)
    const lista = enMail.datos as Array<{ titulo: string; coincide: boolean; usuario: string; tieneTotp: boolean }>
    equal('en mail.google.com sale Google primero', lista[0]?.titulo, 'Google')
    check('marcado como de esta web', lista[0]?.coincide === true)
    check('y detrás lo más usado, marcado como de otra web', lista[1]?.titulo === 'GitHub' && !lista[1].coincide && lista[1].tieneTotp)
    equal('lo de la web y ocho más', lista.length, 9)
    check('Amazon, sin usar, no sale sin buscarlo', !lista.some((e) => e.titulo === 'Amazon'))
    check('la lista no lleva contraseñas', !JSON.stringify(lista).includes('Pw-'))
    const buscado = await atender({ id: 3, tipo: 'buscar', url: 'https://mail.google.com', consulta: 'amaz' }, piezas)
    equal('buscando, sale lo de otras webs', (buscado.datos as Array<{ titulo: string }>)[0]?.titulo, 'Amazon')

    const cred = await atender({ id: 4, tipo: 'credenciales', elementoId: g.id }, piezas)
    equal('las credenciales, cuando se piden', (cred.datos as { contrasena: string }).contrasena, 'Pw-google-1')
    equal('y apuntan el uso', caja.listar().find((e) => e.id === g.id)?.usos, 1)
    const credGh = await atender({ id: 5, tipo: 'credenciales', elementoId: conCodigo.id }, piezas)
    check('con el código de un solo uso calculado', /^\d{6}$/.test((credGh.datos as { codigo: string }).codigo))

    await atender({ id: 6, tipo: 'copiar', elementoId: g.id, que: 'usuario' }, piezas)
    await atender({ id: 7, tipo: 'copiarTexto', texto: 'generada-1' }, piezas)
    equal('copiar pasa por CLAC', copiado.join(','), 'ana@gmail.com,generada-1')

    const nuevo = await atender({ id: 8, tipo: 'guardar', url: 'https://www.ejemplo.es/registro', titulo: 'Ejemplo', usuario: 'ana', contrasena: 'Nueva-1' }, piezas)
    equal('guardar una web nueva la crea', (nuevo.datos as { accion: string }).accion, 'creado')
    const cambio = await atender({ id: 9, tipo: 'guardar', url: 'https://ejemplo.es/cuenta', titulo: 'otra cosa', usuario: 'ana', contrasena: 'Nueva-2' }, piezas)
    equal('la misma web y usuario, la actualiza', (cambio.datos as { accion: string }).accion, 'actualizado')
    const id = (cambio.datos as { id: string }).id
    equal('con la contraseña nueva', contrasenaDe(caja.obtener(id)), 'Nueva-2')
    equal('y la de antes en el historial', contrasenaDe(caja.historial(id)[0].detalle), 'Nueva-1')
    equal('guardada con el origen de la web', caja.obtener(id).webs[0], 'https://www.ejemplo.es')
    const sinPw = await atender({ id: 10, tipo: 'guardar', url: 'https://x.es', titulo: '', usuario: 'a', contrasena: '' }, piezas)
    check('sin contraseña no se guarda nada', !sinPw.ok)
    equal('cada guardado avisa a la ventana, y el fallido no', cambios, 2)

    // Rellenar al cargar: solo lo de la web que lo pide.
    const cuentasMail = await atender({ id: 30, tipo: 'rellenarLista', origen: 'https://accounts.google.com' }, piezas)
    const deGoogle = cuentasMail.datos as Array<{ id: string; usuario: string }>
    check('rellenar al cargar ofrece las cuentas de esa web', deGoogle.length === 1 && deGoogle[0].id === g.id, JSON.stringify(deGoogle))
    check('sin contraseñas en la lista', !JSON.stringify(deGoogle).includes('Pw-'))
    const deSuWeb = await atender({ id: 31, tipo: 'rellenarDe', origen: 'https://accounts.google.com', elementoId: g.id }, piezas)
    equal('y da las credenciales de su web', (deSuWeb.datos as { contrasena: string }).contrasena, 'Pw-google-1')
    const deOtra = await atender({ id: 32, tipo: 'rellenarDe', origen: 'https://malvada.es', elementoId: g.id }, piezas)
    check('pero a otra web no se las da', !deOtra.ok && !JSON.stringify(deOtra).includes('Pw-google-1'), JSON.stringify(deOtra))
    const sinNada = await atender({ id: 33, tipo: 'rellenarLista', origen: 'https://malvada.es' }, piezas)
    equal('una web sin cuentas no recibe ninguna', (sinNada.datos as unknown[]).length, 0)
    const conCodigoAlCargar = await atender({ id: 34, tipo: 'rellenarDe', origen: 'https://github.com', elementoId: conCodigo.id }, piezas)
    check('al cargar no se rellena el código de un solo uso', conCodigoAlCargar.ok && (conCodigoAlCargar.datos as { codigo: string | null }).codigo === null, JSON.stringify(conCodigoAlCargar.ok))

    caja.bloquear()
    estado = 'bloqueada'
    const bloqueada = await atender({ id: 11, tipo: 'buscar', url: 'https://google.com', consulta: '' }, piezas)
    check('bloqueada, no da nada', !bloqueada.ok && /bloqueada/.test(bloqueada.error ?? ''))
    const mala = await atender({ id: 12, tipo: 'desbloquear', contrasena: 'no es esta' }, piezas)
    check('desbloquear con otra contraseña falla', !mala.ok && /no es correcta/.test(mala.error ?? ''))
    const buena = await atender({ id: 13, tipo: 'desbloquear', contrasena: 'una contraseña bastante larga' }, piezas)
    check('y con la buena abre', buena.ok && caja.abierta())
    await atender({ id: 14, tipo: 'abrirElemento', elementoId: g.id }, piezas)
    equal('abrir en CLAC pasa el elemento', abiertos[0], g.id)
    // Si la lista del popup va por detrás de la caja (el elemento ya no está),
    // que lo diga la extensión y no que le llegue a la ventana un id roto.
    const abrirBorrado = await atender({ id: 15, tipo: 'abrirElemento', elementoId: 'no-existe' }, piezas)
    check('abrir un elemento que ya no existe falla', !abrirBorrado.ok && /ya no existe/.test(abrirBorrado.error ?? ''))
    equal('y no llega a la ventana', abiertos.length, 1)
    caja.cerrar()

    // El puente, de verdad: un Node que habla mensajería nativa por un lado y
    // un canal con nombre por el otro.
    const usuarioFalso = `prueba-${process.pid}`
    const tubo = `\\\\.\\pipe\\clac-navegador-${usuarioFalso}`
    const recibido: string[] = []
    const enchufes: Array<{ destroy: () => void }> = []
    const servidor = createServer((s) => {
      enchufes.push(s)
      s.setEncoding('utf8')
      s.on('data', (t: string) => {
        for (const linea of t.split('\n').filter(Boolean)) {
          recibido.push(linea)
          const p = JSON.parse(linea) as { id: number; tipo: string }
          s.write(JSON.stringify({ id: p.id, ok: true, datos: { eco: p.tipo, ñ: 'año' } }) + '\n')
        }
      })
    })
    await new Promise<void>((r) => servidor.listen(tubo, r))
    const puente = spawn(process.execPath, [join(process.cwd(), 'src', 'main', 'navegador', 'anfitrion.cjs')], {
      env: { ...process.env, USERNAME: usuarioFalso }
    })
    const mandar = (o: object): void => {
      const cuerpo = Buffer.from(JSON.stringify(o), 'utf8')
      const cab = Buffer.alloc(4)
      cab.writeUInt32LE(cuerpo.length)
      puente.stdin.write(Buffer.concat([cab, cuerpo]))
    }
    const respuestas: Array<{ id: number; datos?: { eco: string; ñ: string } }> = []
    let bruto = Buffer.alloc(0)
    puente.stdout.on('data', (d: Buffer) => {
      bruto = Buffer.concat([bruto, d])
      while (bruto.length >= 4 && bruto.length >= 4 + bruto.readUInt32LE(0)) {
        const n = bruto.readUInt32LE(0)
        respuestas.push(JSON.parse(bruto.subarray(4, 4 + n).toString('utf8')))
        bruto = bruto.subarray(4 + n)
      }
    })
    mandar({ id: 1, tipo: 'estado' })
    mandar({ id: 2, tipo: 'buscar', url: 'https://ejemplo.es', consulta: 'ñandú' })
    for (let i = 0; i < 50 && respuestas.length < 2; i++) await new Promise((r) => setTimeout(r, 50))
    equal('el puente pasa los mensajes a CLAC', recibido.length, 2)
    equal('y trae las respuestas, en orden', respuestas.map((r) => r.id).join(','), '1,2')
    equal('sin romper las eñes por el camino', respuestas[1]?.datos?.ñ, 'año')
    check('la búsqueda llega entera', JSON.parse(recibido[1]).consulta === 'ñandú')
    // Cerrar CLAC es cerrar el canal y cortar lo que tuviera conectado.
    servidor.close()
    enchufes.forEach((e) => e.destroy())
    await new Promise((r) => setTimeout(r, 100))
    mandar({ id: 3, tipo: 'estado' })
    for (let i = 0; i < 50 && respuestas.length < 3; i++) await new Promise((r) => setTimeout(r, 50))
    check('con CLAC cerrada, lo dice', (respuestas[2] as { cerrada?: boolean })?.cerrada === true)
    puente.stdin.end()
  }

  /* ================================================================ */
  section('Llaves de acceso')
  {
    // El dominio de la llave, que es lo que impide usarla en una web falsa.
    equal('sin rpId, el de la página', rpIdDe('https://github.com'), 'github.com')
    equal('un subdominio puede pedir el dominio de arriba', rpIdDe('https://gist.github.com', 'github.com'), 'github.com')
    throws('pero no al revés', () => rpIdDe('https://github.com', 'gist.github.com'), /pide una llave/)
    throws('ni el de otra web', () => rpIdDe('https://acceso-seguro.com', 'santander.es'), /pide una llave/)
    // Los sufijos públicos: donde cualquiera abre su web, y por eso una llave
    // hecha para todo el sufijo valdría en la del vecino.
    throws('ni un sufijo público', () => rpIdDe('https://tienda.ejemplo.co.uk', 'co.uk'), /no es un dominio/)
    throws('ni el de otro país', () => rpIdDe('https://tienda.ejemplo.com.ar', 'com.ar'), /no es un dominio/)
    throws('ni uno de país que no esté apuntado', () => rpIdDe('https://tienda.com.my', 'com.my'), /no es un dominio/)
    throws('ni los japoneses', () => rpIdDe('https://algo.ne.jp', 'ne.jp'), /no es un dominio/)
    throws('ni los coreanos', () => rpIdDe('https://algo.or.kr', 'or.kr'), /no es un dominio/)
    throws('ni los tailandeses', () => rpIdDe('https://algo.co.th', 'co.th'), /no es un dominio/)
    throws('ni «gov.br»', () => rpIdDe('https://algo.gov.br', 'gov.br'), /no es un dominio/)
    throws('ni uno donde cualquiera abre su sitio', () => rpIdDe('https://ana.github.io', 'github.io'), /no es un dominio/)
    throws('ni los alojamientos de páginas', () => rpIdDe('https://ana.pages.dev', 'pages.dev'), /no es un dominio/)
    throws('ni un dominio de un solo trozo', () => rpIdDe('https://ejemplo.es', 'es'), /no es un dominio/)
    // Y lo que sí es de alguien, aunque lo parezca.
    equal('el dominio de verdad bajo un sufijo doble, sí', rpIdDe('https://tienda.ejemplo.co.uk', 'ejemplo.co.uk'), 'ejemplo.co.uk')
    equal('y la página de uno en un alojamiento compartido', rpIdDe('https://ana.github.io'), 'ana.github.io')
    equal('un correo alemán no es un sufijo', rpIdDe('https://buzon.web.de', 'web.de'), 'web.de')
    equal('ni una web de tres piezas de país', rpIdDe('https://tienda.ejemplo.com.my', 'ejemplo.com.my'), 'ejemplo.com.my')
    throws('ni una web sin cifrar', () => rpIdDe('http://ejemplo.es'), /https/)
    throws('ni una dirección IP', () => rpIdDe('https://192.168.1.10'), /dominio/)
    equal('en local sí, para probar', rpIdDe('http://localhost:8080'), 'localhost')

    const dir = carpetaTemporal()
    const caja = new CajaFuerte(dir, { N: 2 ** 10 })
    const clave = nuevaClaveSecreta(nuevoIdCuenta())
    caja.crear('una contraseña bastante larga', clave)
    let estado: EstadoSesion = 'abierta'
    let cambios = 0
    const piezas: Piezas = {
      caja: () => caja,
      estado: () => estado,
      ajustes: () => leerAjustes(caja.db),
      version: '9.9.9',
      desbloquear: (pw) => void caja.desbloquear(pw, clave.secreto),
      helloListo: () => true,
      desbloquearHello: async () => undefined,
      copiar: async () => ({ segundos: 90 }),
      abrirElemento: () => undefined,
      alCambiar: () => cambios++
    }

    const reto = Buffer.from('un reto de la web que tiene 32 by').toString('base64url')
    const usuarioId = Buffer.from([1, 2, 3, 4]).toString('base64url')
    const crear = await atender(
      {
        id: 1,
        tipo: 'llaveCrear',
        origen: 'https://github.com',
        rpId: 'github.com',
        rpNombre: 'GitHub',
        usuarioId,
        usuario: 'ana-dev',
        nombre: 'Ana',
        reto,
        algoritmos: [-7, -257],
        excluir: []
      },
      piezas
    )
    check('se crea la llave', crear.ok, crear.error ?? '')
    const hecha = crear.datos as RespuestaCrearLlave
    check('lo que sale hacia el navegador no lleva la clave privada', !JSON.stringify(hecha).includes('privada'))
    equal('avisa a la ventana de que hay algo nuevo', cambios, 1)

    // A partir de aquí se comprueba como lo haría la web: descifrando el CBOR
    // de la atestación con un lector escrito aparte, aquí mismo.
    const atestacion = leerCbor(Buffer.from(hecha.attestationObject, 'base64url')) as Record<string, unknown>
    equal('la atestación es «none»', atestacion.fmt, 'none')
    equal('y no cuenta nada del aparato', JSON.stringify(atestacion.attStmt), '{}')
    const datos = atestacion.authData as Buffer
    check('el resumen del dominio es el de github.com', datos.subarray(0, 32).equals(sha256Prueba('github.com')))
    const banderas = datos[32]
    check('dice que hay alguien delante y verificado', (banderas & 0x01) !== 0 && (banderas & 0x04) !== 0)
    check('y que lleva credencial dentro', (banderas & 0x40) !== 0)
    equal('el contador va a cero', datos.readUInt32BE(33), 0)
    check('el AAGUID va a ceros', datos.subarray(37, 53).every((b) => b === 0))
    const largoId = datos.readUInt16BE(53)
    equal('el identificador de la credencial es el que dice', datos.subarray(55, 55 + largoId).toString('base64url'), hecha.id)
    const cose = leerCbor(datos.subarray(55 + largoId)) as Record<number, unknown>
    equal('la clave pública es ES256', cose[3], -7)
    equal('en la curva P-256', cose[-1], 1)
    const publica = createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: (cose[-2] as Buffer).toString('base64url'), y: (cose[-3] as Buffer).toString('base64url') },
      format: 'jwk'
    })
    check(
      'la clave pública suelta es la misma que la del CBOR',
      publica.export({ type: 'spki', format: 'der' }).toString('base64url') === hecha.clavePublica
    )
    const cliente = JSON.parse(Buffer.from(hecha.clientDataJSON, 'base64url').toString('utf8')) as Record<string, unknown>
    equal('el clientData es de creación', cliente.type, 'webauthn.create')
    equal('con el reto de la web', cliente.challenge, reto)
    equal('y con el origen de verdad', cliente.origin, 'https://github.com')

    // Dónde ha quedado guardada.
    const elemento = caja.obtener(hecha.elementoId)
    equal('se guarda como un inicio de sesión', elemento.categoria, 'login')
    equal('con el nombre de la web', elemento.titulo, 'GitHub')
    equal('y su origen', elemento.webs[0], 'https://github.com')
    equal('con el usuario de la cuenta', usuarioDe(elemento), 'ana-dev')
    equal('y sin contraseña', contrasenaDe(elemento), '')
    const guardadas = llavesDe(elemento)
    equal('lleva una llave dentro', guardadas.length, 1)
    equal('en un campo que no se teclea', guardadas[0].campo.tipo, 'llave')
    equal('de github.com', guardadas[0].llave.rpId, 'github.com')

    // Entrar: la firma se comprueba con la clave pública, como haría la web.
    const retoEntrar = Buffer.from('otro reto distinto, este de entrar').toString('base64url')
    const entrar = await atender(
      { id: 2, tipo: 'llaveFirmar', origen: 'https://github.com', rpId: 'github.com', reto: retoEntrar, credencial: hecha.id },
      piezas
    )
    check('firma al entrar', entrar.ok, entrar.error ?? '')
    const firmado = entrar.datos as RespuestaFirmarLlave
    const datosEntrar = Buffer.from(firmado.authenticatorData, 'base64url')
    const clienteEntrar = Buffer.from(firmado.clientDataJSON, 'base64url')
    equal('el clientData es de entrada', JSON.parse(clienteEntrar.toString('utf8')).type, 'webauthn.get')
    equal('sin la credencial dentro, que ya la tiene la web', datosEntrar.length, 37)
    check(
      'y la firma cuadra con la clave pública',
      verify('sha256', Buffer.concat([datosEntrar, sha256Prueba(clienteEntrar)]), publica, Buffer.from(firmado.firma, 'base64url'))
    )
    check(
      'una firma no vale con otro reto',
      !verify(
        'sha256',
        Buffer.concat([datosEntrar, sha256Prueba(Buffer.from('{"type":"webauthn.get","challenge":"otro"}'))]),
        publica,
        Buffer.from(firmado.firma, 'base64url')
      )
    )
    equal('devuelve la cuenta de la web', firmado.usuarioId, usuarioId)
    equal('y apunta el uso', caja.listar().find((e) => e.id === hecha.elementoId)?.usos, 1)

    // Lo que no puede pasar.
    const otraWeb = await atender(
      { id: 3, tipo: 'llaveFirmar', origen: 'https://github.com.acceso-seguro.es', rpId: 'github.com', reto: retoEntrar, credencial: hecha.id },
      piezas
    )
    check('una web falsa no consigue que firme', !otraWeb.ok && otraWeb.nombreError === 'SecurityError')
    const sinLlave = await atender(
      { id: 4, tipo: 'llaveFirmar', origen: 'https://github.com', reto: retoEntrar, credencial: 'aaaaaaaaaaaaaaaaaaaaaa' },
      piezas
    )
    check('una credencial que no está, tampoco', !sinLlave.ok && sinLlave.nombreError === 'NotAllowedError')
    const repetida = await atender(
      { id: 5, tipo: 'llaveCrear', origen: 'https://github.com', rpId: 'github.com', usuarioId, usuario: 'ana-dev', reto, algoritmos: [-7], excluir: [hecha.id] },
      piezas
    )
    check('si la web ya tiene la llave, se le dice', !repetida.ok && repetida.nombreError === 'InvalidStateError')
    const sinEs256 = await atender(
      { id: 6, tipo: 'llaveCrear', origen: 'https://github.com', usuarioId, usuario: 'ana-dev', reto, algoritmos: [-257], excluir: [] },
      piezas
    )
    check('y si pide otro tipo de clave, también', !sinEs256.ok && sinEs256.nombreError === 'NotSupportedError')

    // Buscar las llaves de una web.
    const cuales = await atender({ id: 7, tipo: 'llaves', origen: 'https://gist.github.com', rpId: 'github.com' }, piezas)
    const estadoLlaves = cuales.datos as EstadoLlaves
    equal('desde un subdominio se ven las del dominio', estadoLlaves.llaves.length, 1)
    equal('con el usuario para elegir', estadoLlaves.llaves[0].usuario, 'ana-dev')
    check('y no viaja nada de la clave privada', !JSON.stringify(estadoLlaves).includes('privada'))
    const enOtra = await atender({ id: 8, tipo: 'llaves', origen: 'https://www.ejemplo.es' }, piezas)
    equal('en otra web no hay ninguna', (enOtra.datos as EstadoLlaves).llaves.length, 0)

    // La misma cuenta otra vez: se cambia la llave, no se apilan.
    const segunda = await atender(
      { id: 9, tipo: 'llaveCrear', origen: 'https://github.com', rpId: 'github.com', usuarioId, usuario: 'ana-dev', reto, algoritmos: [-7], excluir: [] },
      piezas
    )
    const dosVeces = await atender({ id: 10, tipo: 'llaves', origen: 'https://github.com' }, piezas)
    equal('crear otra para la misma cuenta la sustituye', (dosVeces.datos as EstadoLlaves).llaves.length, 1)
    equal('en el mismo elemento', (segunda.datos as RespuestaCrearLlave).elementoId, hecha.elementoId)
    check('y la de antes se queda en el historial', caja.historial(hecha.elementoId).length > 0)

    // Otra cuenta de la misma web: un elemento nuevo.
    const otraCuenta = await atender(
      {
        id: 11,
        tipo: 'llaveCrear',
        origen: 'https://github.com',
        rpId: 'github.com',
        usuarioId: Buffer.from([9, 9]).toString('base64url'),
        usuario: 'ana-trabajo',
        reto,
        algoritmos: [-7],
        excluir: []
      },
      piezas
    )
    check('otra cuenta de la misma web va a su elemento', (otraCuenta.datos as RespuestaCrearLlave).elementoId !== hecha.elementoId)
    equal('y salen las dos para elegir', ((await atender({ id: 12, tipo: 'llaves', origen: 'https://github.com' }, piezas)).datos as EstadoLlaves).llaves.length, 2)

    // Con la caja bloqueada no se firma, pero se puede saber que está bloqueada.
    caja.bloquear()
    estado = 'bloqueada'
    const cerrada = await atender({ id: 13, tipo: 'llaves', origen: 'https://github.com' }, piezas)
    check('bloqueada, lo dice y no enseña ninguna', cerrada.ok && (cerrada.datos as EstadoLlaves).sesion === 'bloqueada' && (cerrada.datos as EstadoLlaves).llaves.length === 0)
    const mentira = await atender({ id: 14, tipo: 'llaves', origen: 'https://acceso-seguro.com', rpId: 'santander.es' }, piezas)
    check('y bloqueada tampoco se cree el dominio que diga la web', !mentira.ok && mentira.nombreError === 'SecurityError')
    const noFirma = await atender({ id: 15, tipo: 'llaveFirmar', origen: 'https://github.com', reto: retoEntrar, credencial: hecha.id }, piezas)
    check('y no firma nada', !noFirma.ok && /bloqueada/.test(noFirma.error ?? ''))
    caja.cerrar()

    check('desde una página solo se pueden pedir cuatro cosas', PETICIONES_DE_PAGINA.join(',') === 'llaves,llaveCrear,llaveFirmar,desbloquearHello')
    check('nunca las credenciales de un elemento', !(PETICIONES_DE_PAGINA as readonly string[]).includes('credenciales'))
  }

  section('El portero del canal')
  {
    // Aquí el «navegador» es este Node y el «puente de CLAC», el Node que lo
    // arranca: la misma familia que Opera ▸ cmd.exe ▸ CLAC.exe, con otros nombres.
    const anfitrion = join(process.cwd(), 'src', 'main', 'navegador', 'anfitrion.cjs')
    const probar = async (
      nombre: string,
      exe: string,
      navegadores: string[],
      conCmd = false
    ): Promise<{ respuesta: { ok?: boolean; datos?: { eco: string } } | null; rechazo: string | null; pedidas: string[] }> => {
      const usuario = `portero-${nombre}-${process.pid}`
      const pedidas: string[] = []
      let rechazo: string | null = null
      let listo = false
      const portero = arrancarPortero({
        tubo: `\\\\.\\pipe\\clac-navegador-${usuario}`,
        exe,
        navegadores,
        alPedir: async (linea) => {
          pedidas.push(linea)
          const p = JSON.parse(linea) as { id: number; tipo: string }
          return JSON.stringify({ id: p.id, ok: true, datos: { eco: p.tipo } })
        },
        alRechazar: (_pid, motivo) => (rechazo = motivo),
        alListo: () => (listo = true)
      })
      for (let i = 0; i < 200 && !listo; i++) await new Promise((r) => setTimeout(r, 50))
      // El navegador de verdad lo arranca así: cmd.exe /d /c, y cmd.exe al puente.
      const puente = conCmd
        ? spawn('cmd.exe', ['/d', '/c', process.execPath, anfitrion], { env: { ...process.env, USERNAME: usuario } })
        : spawn(process.execPath, [anfitrion], { env: { ...process.env, USERNAME: usuario } })
      let bruto = Buffer.alloc(0)
      let respuesta: { ok?: boolean; datos?: { eco: string } } | null = null
      puente.stdout.on('data', (d: Buffer) => {
        bruto = Buffer.concat([bruto, d])
        if (bruto.length >= 4 && bruto.length >= 4 + bruto.readUInt32LE(0)) respuesta = JSON.parse(bruto.subarray(4, 4 + bruto.readUInt32LE(0)).toString('utf8'))
      })
      const cuerpo = Buffer.from(JSON.stringify({ id: 1, tipo: 'estado' }), 'utf8')
      const cab = Buffer.alloc(4)
      cab.writeUInt32LE(cuerpo.length)
      puente.stdin.write(Buffer.concat([cab, cuerpo]))
      for (let i = 0; i < 60 && !respuesta && !rechazo; i++) await new Promise((r) => setTimeout(r, 50))
      await new Promise((r) => setTimeout(r, 150))
      puente.stdin.end()
      portero.parar()
      return { respuesta, rechazo, pedidas }
    }

    const bueno = await probar('bueno', process.execPath, ['node.exe'])
    check('el portero abre el canal y deja pasar al puente', bueno.respuesta?.ok === true && bueno.respuesta.datos?.eco === 'estado', String(bueno.rechazo))
    equal('y la petición llega a CLAC', bueno.pedidas.length, 1)

    const porCmd = await probar('cmd', process.execPath, ['node.exe'], true)
    check('también con cmd.exe en medio, como lo abre el navegador', porCmd.respuesta?.ok === true, String(porCmd.rechazo))

    const otro = await probar('otro', 'C:\\Windows\\notepad.exe', ['node.exe'])
    check('otro programa no pasa', otro.rechazo !== null && /no es el puente de CLAC/.test(otro.rechazo), String(otro.rechazo))
    equal('y a CLAC no le llega nada', otro.pedidas.length, 0)

    const sinNavegador = await probar('huerfano', process.execPath, ['opera.exe', 'chrome.exe'])
    check('el puente arrancado fuera del navegador no pasa', sinNavegador.rechazo !== null && /no lo ha abierto un navegador/.test(sinNavegador.rechazo), String(sinNavegador.rechazo))
    equal('y tampoco le llega nada', sinNavegador.pedidas.length, 0)
  }

  section('PowerShell con un guion largo')
  {
    // El del ayudante pasa de 13.000 caracteres: en la línea de órdenes, con
    // -EncodedCommand, eso ya no cabía (spawn ENAMETOOLONG desde la 1.6.0).
    const relleno = Array.from({ length: 400 }, (_, i) => `# relleno ${i} ${'x'.repeat(40)}`).join('\n')
    const guion = [
      "$ErrorActionPreference = 'Stop'",
      "$script:texto = @'",
      'dentro',
      "'@",
      relleno,
      '$linea = [Console]::In.ReadLine()',
      '[Console]::Out.WriteLine("$($script:texto.Trim()) $linea [$env:CLAC_GUION] $env:CLAC_OTRA")'
    ].join('\n')
    check('el guion de prueba no cabría en la línea de órdenes', Buffer.from(guion, 'utf16le').toString('base64').length > 32_767)
    const p = lanzarPowerShell(guion, ['-Sta'], { CLAC_OTRA: 'otra' })
    let salida = ''
    p.stdout.setEncoding('utf8')
    p.stdout.on('data', (t: string) => (salida += t))
    const fin = new Promise<number | null>((r) => p.on('exit', r))
    p.stdin.write('hola\n')
    p.stdin.end()
    const codigo = await fin
    equal('arranca, lee la entrada y contesta', salida.trim(), 'dentro hola [] otra')
    equal('y termina bien', codigo, 0)
    let largo = ''
    try {
      lanzarPowerShell('#'.repeat(40_000), [])
    } catch (error) {
      largo = String(error)
    }
    check('uno que no cabe ni en la variable se rechaza con un error claro', /demasiado largo/.test(largo))
  }

  console.log(`\n${passed} bien, ${failed} mal`)
  for (const dir of carpetas) rmSync(dir, { recursive: true, force: true })
  if (failed > 0) process.exit(1)
}

/** Un lector de CBOR escrito aquí aparte, para comprobar lo que sale de CLAC. */
function leerCbor(b: Buffer, pos = { i: 0 }): unknown {
  const inicial = b[pos.i++]
  const mayor = inicial >> 5
  const corto = inicial & 0x1f
  let largo = corto
  if (corto === 24) largo = b[pos.i++]
  else if (corto === 25) {
    largo = b.readUInt16BE(pos.i)
    pos.i += 2
  } else if (corto === 26) {
    largo = b.readUInt32BE(pos.i)
    pos.i += 4
  }
  if (mayor === 0) return largo
  if (mayor === 1) return -largo - 1
  if (mayor === 2 || mayor === 3) {
    const trozo = b.subarray(pos.i, pos.i + largo)
    pos.i += largo
    return mayor === 2 ? trozo : trozo.toString('utf8')
  }
  if (mayor === 5) {
    const mapa: Record<string, unknown> = {}
    for (let i = 0; i < largo; i++) {
      const llave = leerCbor(b, pos) as string | number
      mapa[String(llave)] = leerCbor(b, pos)
    }
    return mapa
  }
  throw new Error('CBOR que no se entiende')
}

function sha256Prueba(dato: Buffer | string): Buffer {
  return createHash('sha256').update(dato).digest()
}

function conValores(categoriaId: ElementoLista['categoria'], valores: Record<string, string>): Detalle {
  const s = seccionesDePlantilla(categoriaId)
  for (const c of s[0].campos) if (c.clave && valores[c.clave] != null) c.valor = valores[c.clave]
  return { secciones: s, notas: '' }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
