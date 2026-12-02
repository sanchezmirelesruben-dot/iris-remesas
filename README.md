# Iris: remesas comunitarias EE. UU. ⇄ México sobre Polkadot

Alguien en EE. UU. paga 100 USD por Zelle y su familiar en México recibe pesos por SPEI en segundos,
sin comisión y sin una empresa que guarde el dinero: un contrato con reglas públicas bloquea, asigna y libera.
También funciona al revés: pesos por SPEI en México, dólares por Zelle en EE. UU.

> Reemplazamos al intermediario que decide por uno que solo obedece reglas públicas.

**Pruébala en tu teléfono:** abre la Polkadot App y busca **`iris-remesas.dot`** (sección 4).

- Contratos (Solidity 0.8.28): [contracts/](contracts/) (`MockUSD.sol`, `Remesa.sol` para EE. UU. → México y
  `RemesaInversa.sol` para México → EE. UU.)
- App (Vite + React + viem + Polkadot Product SDK 0.39.0): [app/](app/)
- Diseño original: [docs/superpowers/specs/2026-10-31-remesa-demo-design.md](docs/superpowers/specs/2026-10-31-remesa-demo-design.md)

## Equipo

- Rubén Sánchez Mireles
- Chelsea Sánchez Rincón
- Ruben Aguillon Segura
- Javier Isaac Mendoza Medellin

---

## 1. Probarla en 3 comandos (demo local, todas las funciones)

Necesitas **Node 22.19 o más reciente** y **pnpm 12.6.0** (el proyecto solo funciona con pnpm; con npm falla).

```sh
npm install -g pnpm@12.6.0     # una sola vez, si no tienes pnpm
cd app
pnpm install
pnpm demo
```

Abre **http://localhost:5173**. `pnpm demo` levanta una blockchain local (Ganache), despliega los tres contratos,
aprueba y registra a los dos cajeros en los dos sentidos, registra la cuenta de México y arranca la app (con un
pequeño robot que atiende los envíos México → EE. UU.). No necesitas
wallet, tokens ni llaves: las 4 cuentas de la demo ya vienen listas y puedes usarlas todas.
Ctrl+C apaga todo; la próxima vez empieza de cero.

La referencia local arranca en 17.00 MXN/USD. Para usar el dólar de hoy, ver la sección 2.

### Qué probar (recorrido sugerido)

| # | Dónde | Qué hacer | Qué demuestra |
|---|---|---|---|
| 1 | Menú de inicio | "Enviar dinero" | Pantalla de bienvenida estilo app bancaria, tipo de cambio del día |
| 2 | Inicio → chip **EE. UU.** | Toca "Crea tu cuenta" y regístrate (usuario, nombre, foto) | Registro en pasos, guardado con una sola firma en el contrato |
| 3 | Enviar | Monto (prueba más de $2,000 o menos de $1) → para **@maria** → Revisar | Flujo en 3 pasos, tope por cajero, montos con su moneda (USD / MXN) |
| 4 | Revisa tu envío | Mira el desglose y **¿Cuánto llega a México?** | Tipo del cajero vs **referencia Banxico**, margen de los cajeros, comisión $0 y comparación en pesos con un envío tradicional (5–7%) |
| 5 | Confirmar | Confirma el envío | Animación de carga solo durante movimientos |
| 6 | Seguimiento | Abre ⚙ → **Cajera US** y **Cajero MX** para confirmar el Zelle y pagar el SPEI | Línea de tiempo en vivo y "Llegó en m:ss"; si un paso pasa de 90 s, un aviso explica que el dinero sigue seguro |
| 7 | Movimientos → un envío | "Descargar comprobante" | Ticket con cada paso y su transacción; se descarga como imagen con QR al explorador |
| 8 | Inicio → chip **México** | Revisa saldo, avisos (campana) y "Recibí" | Lado del receptor; fecha en que el envío se libera solo si no confirma |
| 9 | ⚙ → Preparar | "Adelantar el reloj 24 h" | Liberación automática: un envío pagado y sin confirmar se libera a las 24 h |
| 10 | ⚙ → Preparar | "Adelantar el reloj 16 min" | Caducidad de reservas y reasignación de cajero por tiempo |
| 11 | Contactos | Agrega un contacto y envíale desde ahí | Contactos guardados solo en el dispositivo |
| 12 | Perfil | Toca la CLABE; "Cerrar sesión" | CLABE oculta hasta tocarla; cerrar sesión con opción de borrar los datos del dispositivo |
| 13 | Perfil → Apariencia | Automático / Claro / Oscuro | Modo claro y oscuro |
| 14 | Botón ← de la app o del teléfono | Movimientos → un ticket → regresar | Navegación hacia atrás con animación y la misma posición de la pantalla |
| 15 | ⚙ → Demo en pantalla dividida | Envía y mira los 4 teléfonos a la vez | Remitente, cajera US, cajero MX y receptor al mismo tiempo |
| 16 | ⚙ → Cajero MX | "Cambiar" el máximo por envío | El cajero ajusta su tope; el contrato pide garantía suficiente |
| 17 | Inicio → **Reglas públicas, números en vivo** | Abre Transparencia | Total enviado y entregado, ahorro de la comunidad, reglas del contrato, garantía de los cajeros y tiempo típico, todo leído del contrato |
| 18 | Inicio (chip **México**) → **Envía dinero a EE. UU.** | $2,000 MXN → `@usuario` de la cuenta de EE. UU. → Enviar | Sentido inverso: SPEI de entrada, Zelle de salida; el robot de la demo mueve el envío en segundos |
| 19 | Misma pantalla, sección **Te enviaron desde México** | "Sí, me llegó" | Quien recibe en EE. UU. confirma y la garantía pasa al cajero de EE. UU. |
| 20 | Movimientos | Mira la lista, el **Resumen mensual** y un envío México → EE. UU. | Historial con los dos sentidos (cada uno en su moneda), gráfica de los últimos 6 meses con tabla y ahorro aproximado |
| 21 | Revisa tu envío | Marca **Repetir cada mes** y confirma | Envíos programados: el día que toca, el inicio dice "Hoy toca enviar…" y abre el envío ya lleno |
| 22 | Recibir → **Cobrar** | Pon un monto → Código QR o Enlace de cobro | Cobrar con QR o con un enlace (WhatsApp, compartir, copiar) que llena el @usuario y el monto |
| 23 | Perfil → Seguridad | **Confirmar envíos con huella o rostro** | Candado extra con el sensor del teléfono (WebAuthn) antes de mandar dinero |
| 24 | Inicio o Perfil → Idioma | **English** | Toda la app del usuario en inglés |
| 25 | Pantalla de inicio | Cambia entre Claro y Oscuro | Fondo animado de la marca en los dos modos |

### Pruebas automáticas

```sh
cd app
pnpm test
```

72 pruebas: flujo completo en los dos sentidos, historial mezclado, Modo cajero (aprobación, registro y garantía),
envíos programados, resumen mensual, traducción al inglés, enlaces de cobro, caducidad, reasignación, disputa, liberación a las 24 h, topes de
margen, perfiles y usuarios únicos, privacidad de la CLABE (cifrada, nunca visible en la cadena ni en los
eventos), CLABE y tarjeta reales (dígito verificador y banco), fotos, permisos de la Polkadot App, administrador
del contrato, bot de precio, formato de montos, números de Transparencia, comparación con un envío tradicional
y lectura del tipo de cambio desde un teléfono sin llaves de cajero.

---

## 2. Bot de precio del dólar (FIX de Banxico)

El tipo de cambio de referencia del contrato y el precio del cajero de México siguen el **FIX oficial de
Banco de México** (serie SF43718), que se publica una vez por día hábil. El bot lo consulta cada hora y solo
envía transacciones cuando el FIX cambió. Si el dólar sube, ajusta primero al cajero y luego la referencia
(y al revés si baja), para que los envíos nunca se queden sin cajero. Si existe `RemesaInversa`, también mueve
el precio del cajero de México para el sentido México → EE. UU. (1% sobre la referencia en la demo). Rechaza valores fuera de 5–50 MXN o
saltos de más de 10%.

**Probarlo en la demo local, sin token** (con `pnpm demo` corriendo, en otra terminal):

```sh
cd app
pnpm precio --local --fix 19.80 --dry-run   # muestra qué cambiaría, no envía nada
pnpm precio --local --fix 19.80 --forzar    # lo aplica (--forzar: salto > 10% desde el 17.00 inicial)
pnpm precio --local --fix 19.50             # el dólar baja: cambia el orden de las transacciones
```

Recarga la app: el tipo de cambio del Inicio y las cotizaciones cambian.

**Con el FIX real:**

1. Saca un token gratis en https://www.banxico.org.mx/SieAPIRest/service/v1/token
2. Copia `app/.env.precio.example` como `app/.env.precio` y pon tu token después de `BANXICO_TOKEN=`.
3. `pnpm precio --local --forzar` (cadena local) o `pnpm precio` (testnet, ver sección 3). Se queda corriendo
   y revisa cada hora; `--once` hace una sola revisión (para el Programador de tareas).

Opciones: `--dry-run` (no envía), `--once` (una revisión), `--forzar` (acepta un salto > 10%),
`--fix 19.80` (valor manual), `--local` (cadena local).

---

## 3. En la red de pruebas real (Polkadot Hub TestNet)

| Dato | Valor |
|---|---|
| Red | Polkadot Hub TestNet, chain ID **420420417**, token PAS |
| RPC | `https://eth-rpc-testnet.polkadot.io` |
| Explorador | https://blockscout-testnet.polkadot.io |
| Faucet | https://faucet.polkadot.io → Paseo → Asset Hub (1000) |
| Despliegue del equipo | `MockUSD` [`0x09c1…AC0A`](https://blockscout-testnet.polkadot.io/address/0x09c152569ba87B49599658858a80775147DbAC0A), `Remesa` [`0x6136…3408`](https://blockscout-testnet.polkadot.io/address/0x613695C3A134CA04ED0114FDEe3781964c4b3408), `RemesaInversa` [`0xaf31…6ac5`](https://blockscout-testnet.polkadot.io/address/0xaf31da288dbbccd536a7cb7177882fbd6e716ac5) (en [app/public/testnet.json](app/public/testnet.json)) |

Cualquiera puede **leer** el despliegue del equipo (perfiles, envíos, tipo de cambio). Para **operarlo**
(aprobar cajeros, mover el precio) hacen falta las llaves de la cuenta administradora, que no están en este
repositorio por seguridad.

### Los dos robots de la testnet

En la testnet nadie toca las pantallas de cajero: dos procesos hacen ese trabajo. Los dos leen las llaves de
`app/.demo-keys.json` (ignorado por git).

| Comando | Qué hace |
|---|---|
| `pnpm cajeros` | Robot de cajeros: confirma el Zelle, paga el SPEI (simulados) y, cada minuto, libera los envíos pagados que llevan 24 h sin confirmar, para que la garantía del cajero no se quede congelada. También atiende México → EE. UU. si existe `RemesaInversa` |
| `pnpm aprobar 0x…` | Aprueba como cajero a una cuenta que lo pidió desde **Perfil → Modo cajero** (en `Remesa` y `RemesaInversa`). `--quitar` lo deshace; `--local` en la cadena local |
| `pnpm cajeros --inversa` | Lo mismo, y si `public/testnet.json` todavía no tiene `RemesaInversa`, la despliega junto al `Remesa` actual (sin tocarlo) y registra a los cajeros |
| `pnpm precio` | Bot de precio (sección 2) con el FIX real |

Si el robot de cajeros está apagado, los envíos se quedan en "Envío creado" y la app avisa que los cajeros
están tardando; la reserva caduca sola a los 15 minutos sin cobrar nada.

### Opción A: tu propio despliegue (recomendada, sin pedir nada a nadie)

1. `cd app` → `pnpm dev` → abre http://localhost:5173 → ⚙ → **Preparar la demo** → **Polkadot Hub TestNet**.
   La app crea 4 cuentas de prueba en tu navegador.
2. Manda PAS a la **abuelita** que muestra la pantalla (desde el faucet o desde tu MetaMask; con 100 PAS sobra).
3. Toca **Desplegar contratos** (la abuelita despliega y queda como administradora) y luego **Preparar demo**.
4. **Exportar cuentas de demo** y pega el texto en `app/.demo-keys.json`. Luego, en dos terminales:
   `pnpm cajeros` y `pnpm precio --dry-run --forzar` (para revisar), luego `pnpm precio`.

También se puede desplegar con **Remix + MetaMask** (compilador 0.8.28, optimizador apagado, entorno
"Browser Extension → MetaMask"): `MockUSD` sin datos y `Remesa` con `token_` = dirección de MockUSD,
`referenceRate_` = `17000000` y `reporter_` = la dirección de la abuelita (la pantalla Preparar la muestra).
Luego pega las dos direcciones en Preparar → "Guardar direcciones" → "Preparar demo". Para el sentido
México → EE. UU., despliega `RemesaInversa` con `token_` = MockUSD y `remesa_` = Remesa, y agrega su dirección
como `"inversa"` en `app/public/testnet.json`.

### Opción B: usar el despliegue del equipo

Pide al equipo el texto de "Exportar cuentas de demo" **por un canal privado** (nunca en GitHub ni en un
chat público), pégalo en ⚙ → Preparar → "Importar cuentas" y en `app/.demo-keys.json`.

> Las llaves de la demo son solo de la red de pruebas, sin dinero real. Aun así, quien las tenga controla el
> contrato de la demo: no las publiques.

---

## 4. Dentro de la Polkadot App (`iris-remesas.dot`)

La app está publicada en **`iris-remesas.dot`** y usa el despliegue del equipo en la testnet.

**Cómo probarla:**

1. Abre la Polkadot App y busca `iris-remesas.dot`.
2. Toca **Crear cuenta** (o **Iniciar sesión** si ya tienes una) y acepta los permisos: conectar tu cuenta y
   el permiso de gas.
3. Elige tu `@usuario`; tu CLABE es opcional (la app revisa el dígito verificador; para probar sirve
   `012180001234567899`).
4. **Enviar dinero** → monto → `@usuario` de quien recibe → confirmar y firmar en el teléfono.
5. Quien recibe entra a **Recibir dinero** y toca "Recibí".
6. **Descargar comprobante** (en un movimiento): la Polkadot App pide permiso para abrir tu navegador, y ahí se
   descarga la imagen. La página del comprobante está en GitHub Pages
   ([recibo.html](https://sanchezmirelesruben-dot.github.io/iris-remesas/recibo.html)); los datos viajan después del
   `#` del enlace y nunca llegan al servidor.
7. **Avisos → Activar**: notificaciones del teléfono cuando tu dinero avanza o te llega un envío.
8. **Agregar otra cuenta** (en el inicio o en "Ya tienes una cuenta"): cada cuenta tiene su `@usuario`,
   historial y cuenta bancaria; se cambia entre ellas con "Cambiar de cuenta". Al iniciar sesión, si la cuenta
   en uso quedó sin registrar, la app vuelve sola a la tuya.
9. **Perfil → Modo cajero**: cualquiera puede volverse cajero. Comparte tu dirección con el equipo
   (`pnpm aprobar 0x…`), y luego eliges México (SPEI) o EE. UU. (Zelle), tu tipo de cambio, tu máximo y
   depositas tu garantía de prueba desde el teléfono. Tus órdenes aparecen en la misma pantalla.
10. **Perfil → Seguridad**: confirmar cada envío con huella o rostro. **Idioma**: Español / English.

No necesitas PAS ni dinero real: el gas lo paga la Polkadot App con **PGAS** y el Zelle y el SPEI son
simulados. Los cajeros los opera el robot del equipo (sección 3); si un envío no avanza, avísanos.

**Verificado en la Polkadot App para Android e iPhone (28 nov – 2 dic 2026):**

| Función | Estado |
|---|---|
| Conectar la cuenta del Product y pedir el permiso de gas | ✅ |
| Firmar movimientos pagando el gas con PGAS (envío #1: la cuenta tenía 0 PAS y 4.92 PGAS) | ✅ |
| Envío completo entre dos personas, en los dos sentidos (prueba con el profesor: $100 y $2,000) | ✅ |
| Una sola cuenta por persona para enviar y recibir (mismo `@usuario` e historial) | ✅ |
| Crear cuenta, iniciar y cerrar sesión | ✅ |
| Tipo de cambio leído del contrato, sin llaves de cajero en el teléfono | ✅ |
| Foto de perfil guardada en Bulletin (`BulletinAllowance`) | ✅ |
| Polkadot App para iPhone (prueba de un profesor) | ✅ |
| Descargar el comprobante abriendo el navegador (permiso `OpenUrl`) | ✅ |
| Varias cuentas por persona (índices del Product) | ✅ |
| Notificaciones del teléfono (permiso `Notifications`) | Por verificar |
| Envíos México → EE. UU. (`RemesaInversa` desplegada el 2 dic 2026) | Por verificar en el teléfono |
| Enlace de cobro abierto desde otro teléfono (portal `dot.li`) | Por verificar |
| Huella o rostro (WebAuthn dentro de la Polkadot App) | Por verificar |
| Modo cajero firmando el dólar digital (`MockUSD`) desde el teléfono | Por verificar |

Detalles técnicos: Product SDK 0.39.0, firma con el *pipeline* de extensiones 1 (gas en PGAS) y regreso
automático al 0 si el Host no lo acepta, simulación antes de cada firma, un reintento automático (permiso de
gas, sesión o conexión) y mensajes claros si el usuario rechaza un permiso o una firma.

### Publicar una versión nueva

Con `pad` 0.22.1, desde `app/` (PowerShell):

```powershell
pnpm build
function Invoke-Pad { $env:PAD_UPDATE_CHECK = '0'; pnpm dlx --ignore-scripts @polkadot-community-foundation/polkadot-app-deploy@0.22.1 @args }
$env:APP_DOT = 'tmp' + (-join ((Get-Date -Format 'yyyyMMddHHmmss').ToCharArray() | ForEach-Object { [char](97 + [int]"$_") })) + '.dot'
Invoke-Pad .\dist $env:APP_DOT --env devnet --js-merkle
```

Luego el dueño de `iris-remesas.dot`, en `dotns.dot` → Profile → My Domains → **Resolve**, pega el
`Root CID` que imprime `pad` y firma. La pantalla de inicio muestra la fecha del build para confirmar qué
versión carga el teléfono. **Bulletin guarda el contenido unas 2 semanas:** hay que volver a publicar antes de
que caduque.

---

## Qué es real y qué es simulado

| Real (en la cadena) | Simulado |
|---|---|
| Perfiles y usuarios únicos, reserva, garantías, asignación del mejor cajero, tope de margen, caducidad, reasignación, liberación a las 24 h, reputación, historial de movimientos, tickets, en los dos sentidos | Zelle, SPEI y los saldos bancarios en MXN y USD (con la etiqueta "SIMULADO") |
| Los números de Transparencia (se calculan en el teléfono leyendo el contrato) | |
| Dólar digital (`MockUSD`; en producción USDT/USDC/dotUSD) | En la demo local, la foto de perfil se guarda en el navegador (Bulletin solo existe dentro de la Polkadot App) |
| Tipo de cambio de referencia (FIX de Banxico vía el bot de precio) | El costo de un envío tradicional (5–7%) es una cifra aproximada, solo para comparar |
| Firma desde la Polkadot App con gas en PGAS | |

## Privacidad

- La CLABE **nunca** se guarda en claro ni sirve para buscar a alguien: se cifra en el teléfono (ECDH P-256 +
  AES-GCM) con la llave pública de la red de cajeros, y solo los cajeros aprobados pueden leerla para pagar.
  En el perfil se muestra oculta hasta que la tocas.
- La única clave pública para recibir dinero es el `@usuario`.
- Las llaves viven en la Polkadot App; Iris nunca las ve ni las guarda.
- Los contactos, los envíos programados y la copia de tu CLABE viven solo en tu dispositivo. Al cerrar sesión
  puedes borrarlos.
- La huella o el rostro nunca salen del teléfono: Iris solo recibe un "sí, es la persona" del sensor.
- La foto de perfil es pública: cualquiera que vea tu perfil puede verla.
- El comprobante descargable viaja en el enlace después del `#`: el navegador no manda esa parte a GitHub Pages.
