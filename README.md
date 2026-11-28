# Iris: remesas comunitarias EE. UU. → México sobre Polkadot

Alguien en EE. UU. paga 100 USD por Zelle y su familiar en México recibe pesos por SPEI en segundos,
sin comisión y sin una empresa que guarde el dinero: un contrato con reglas públicas bloquea, asigna y libera.

> Reemplazamos al intermediario que decide por uno que solo obedece reglas públicas.

- Contratos (Solidity 0.8.28): [contracts/](contracts/) (`MockUSD.sol`, `Remesa.sol`)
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

Abre **http://localhost:5173**. `pnpm demo` levanta una blockchain local (Ganache), despliega los contratos,
aprueba y registra a los dos cajeros, registra la cuenta de México y arranca la app. No necesitas
wallet, tokens ni llaves: las 4 cuentas de la demo ya vienen listas y puedes usarlas todas.
Ctrl+C apaga todo; la próxima vez empieza de cero.

### Qué probar (recorrido sugerido)

| # | Dónde | Qué hacer | Qué demuestra |
|---|---|---|---|
| 1 | Menú de inicio | "Enviar dinero" | Pantalla de bienvenida estilo app bancaria, tipo de cambio del día |
| 2 | Inicio → chip **EE. UU.** | Toca "Crea tu cuenta" y regístrate (usuario, nombre, foto) | Registro en pasos; perfil guardado en el contrato; la foto se guarda por su CID |
| 3 | Enviar | Monto (prueba "Máx." y un monto mayor a $2,000) → para **@maria** → Revisar → Confirmar | Flujo de envío en 3 pasos, tope por cajero, tipo de cambio garantizado |
| 4 | Pantalla de carga | Durante cualquier movimiento | Animación de carga (Pac-Man) solo durante movimientos |
| 5 | Seguimiento | Espera unos segundos | Línea de tiempo: Zelle confirmado → cajero MX asignado → SPEI pagado (bancos simulados) |
| 6 | Movimientos → un envío | "Descargar comprobante" | Ticket con cada paso y su transacción en la cadena |
| 7 | Inicio → chip **México** | Revisa saldo, avisos (campana) y "Recibí" | Lado del receptor; CLABE mostrada enmascarada |
| 8 | Contactos | Agrega un contacto y envíale desde ahí | Contactos guardados solo en el dispositivo |
| 9 | Perfil → Apariencia | Automático / Claro / Oscuro | Modo claro y oscuro |
| 10 | Botón ← del navegador o del teléfono | Regresa hasta el inicio | Navegación hacia atrás y opción "Salir de la app" |
| 11 | ⚙ → Demo en pantalla dividida | Envía y mira los 4 teléfonos a la vez | Remitente, cajera US, cajero MX y receptor al mismo tiempo |
| 12 | ⚙ → Cajero MX | "Cambiar" el máximo por envío | El cajero ajusta su tope; el contrato pide garantía suficiente |
| 13 | ⚙ → Preparar | "Adelantar el reloj 16 min" | Caducidad de reservas y reasignación de cajero por tiempo |

### Pruebas automáticas

```sh
cd app
pnpm test
```

32 pruebas: flujo completo, caducidad, reasignación, disputa, topes de margen, perfiles y usuarios únicos,
privacidad de la CLABE (cifrada, nunca visible en la cadena ni en los eventos), fotos (CID), permisos de la
Polkadot App, administrador del contrato y el bot de precio.

---

## 2. Bot de precio del dólar (FIX de Banxico)

El tipo de cambio de referencia del contrato y el precio del cajero de México siguen el **FIX oficial de
Banco de México** (serie SF43718), que se publica una vez por día hábil. El bot lo consulta cada hora y solo
envía transacciones cuando el FIX cambió. Si el dólar sube, ajusta primero al cajero y luego la referencia
(y al revés si baja), para que los envíos nunca se queden sin cajero. Rechaza valores fuera de 5–50 MXN o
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
3. `pnpm precio --local` (cadena local) o `pnpm precio` (testnet, ver sección 3). Se queda corriendo y
   revisa cada hora; `--once` hace una sola revisión (para el Programador de tareas).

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
| Despliegue del equipo | `MockUSD` [`0x09c1…AC0A`](https://blockscout-testnet.polkadot.io/address/0x09c152569ba87B49599658858a80775147DbAC0A), `Remesa` [`0x6136…3408`](https://blockscout-testnet.polkadot.io/address/0x613695C3A134CA04ED0114FDEe3781964c4b3408) (en [app/public/testnet.json](app/public/testnet.json)) |

Cualquiera puede **leer** el despliegue del equipo (perfiles, envíos, tipo de cambio). Para **operarlo**
(aprobar cajeros, mover el precio) hacen falta las llaves de la cuenta administradora, que no están en este
repositorio por seguridad.

### Opción A: tu propio despliegue (recomendada, sin pedir nada a nadie)

1. `cd app` → `pnpm dev` → abre http://localhost:5173 → ⚙ → **Preparar la demo** → **Polkadot Hub TestNet**.
   La app crea 4 cuentas de prueba en tu navegador.
2. Manda PAS a la **abuelita** que muestra la pantalla (desde el faucet o desde tu MetaMask; con 100 PAS sobra).
3. Toca **Desplegar contratos** (la abuelita despliega y queda como administradora) y luego **Preparar demo**.
4. Para el bot de precio: **Exportar cuentas de demo**, pega el texto en `app/.demo-keys.json`
   (ignorado por git) y corre `pnpm precio --dry-run --forzar`, luego `pnpm precio`.

También se puede desplegar con **Remix + MetaMask** (compilador 0.8.28, optimizador apagado, entorno
"Browser Extension → MetaMask"): `MockUSD` sin datos y `Remesa` con `token_` = dirección de MockUSD,
`referenceRate_` = `17000000` y `reporter_` = la dirección de la abuelita (la pantalla Preparar la muestra).
Luego pega las dos direcciones en Preparar → "Guardar direcciones" → "Preparar demo".

### Opción B: usar el despliegue del equipo

Pide al equipo el texto de "Exportar cuentas de demo" **por un canal privado** (nunca en GitHub ni en un
chat público), pégalo en ⚙ → Preparar → "Importar cuentas" y en `app/.demo-keys.json`.

> Las llaves de la demo son solo de la red de pruebas, sin dinero real. Aun así, quien las tenga controla el
> contrato de la demo: no las publiques.

---

## 4. Dentro de la Polkadot App

La app ya trae la integración con el Host (Polkadot App) usando el Product SDK 0.39.0:
cuenta del Product por rol, PGAS (`SmartContractAllowance`), simular antes de firmar, foto de perfil en
Bulletin (`BulletinAllowance`) y mensajes claros si el usuario rechaza un permiso o una firma.

**Estado: por verificar.** Ningún Host se conecta a `localhost`; para probarlo hay que publicar la app con
`pad` en un nombre `.dot` y abrirla desde la Polkadot App (siguiente paso del proyecto). En un navegador normal
la app usa las cuentas de la demo.

---

## Qué es real y qué es simulado

| Real (en la cadena) | Simulado |
|---|---|
| Perfiles y usuarios únicos, reserva, garantías, asignación del mejor cajero, tope de margen, caducidad, reasignación, reputación, historial de movimientos, tickets | Zelle, SPEI y el saldo bancario en MXN (con la etiqueta "SIMULADO") |
| Dólar digital (`MockUSD`; en producción USDT/USDC/dotUSD) | En la demo local, la foto de perfil se guarda en el navegador con su CID real (Bulletin solo existe dentro de la Polkadot App) |
| Tipo de cambio de referencia (FIX de Banxico vía el bot de precio) | |

## Privacidad

- La CLABE **nunca** se guarda en claro ni sirve para buscar a alguien: se cifra en el teléfono (ECDH P-256 +
  AES-GCM) con la llave pública de la red de cajeros, y solo los cajeros aprobados pueden leerla para pagar.
- La única clave pública para recibir dinero es el `@usuario`.
- Los contactos y la copia de tu CLABE viven solo en tu dispositivo.
- La foto de perfil es pública (cualquiera con su CID puede verla).
