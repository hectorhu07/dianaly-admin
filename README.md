# DianaLy Admin

Versión web independiente del POS de escritorio, con la interfaz y los módulos del proyecto `../maquillaje-pos`. Next.js sirve la interfaz y NestJS ejecuta las reglas de negocio sobre MySQL. El POS de Electron y su archivo SQLite permanecen independientes.

## Módulos incluidos

Resumen, punto de venta, inventario, importación CSV, existencias y traspasos, ventas, devoluciones, apartados, colegiaturas/créditos, abonos, reportes, corte de caja con movimientos por método, clientes, sucursales y usuarios.

Cada sucursal preparada tiene su propio consecutivo BR-0001 para la principal (continúa el consecutivo histórico), S02-000001 para la segunda, etc.; el navegador usa WEB-000001. Los folios históricos no se modifican. Venta, crédito o apartado y su anticipo comparten un folio. Un abono posterior obtiene otro. La cancelación conserva el folio original. Los métodos disponibles son Efectivo, Tarjeta, Tarjeta de regalo, Transferencia y Talón de pagos.

## Desarrollo local

Requisitos: Node.js 22 o 24, npm y MySQL 8.0 o posterior. Usar una base exclusiva para esta versión. El esquema utiliza InnoDB, `utf8mb4` y `DECIMAL(14,2)` para importes. La zona horaria de operación se configura como México/Mérida, UTC−06:00.

1. Crear una base MySQL y un usuario con permisos solamente sobre esa base.
2. Copiar `.env.example` a `.env`, completar conexión y definir una contraseña administrativa de al menos 12 caracteres. Nunca subir `.env` a GitHub.
3. Instalar y preparar:

```bash
npm ci
npm run db:migrate
npm run build -w @dianaly/api
npm run dev
```

Abrir http://127.0.0.1:3000. La API escucha en http://127.0.0.1:3001. El usuario inicial se define con `ADMIN_USERNAME` y su contraseña con `ADMIN_PASSWORD`. Se genera solo durante la primera migración; cambiar la variable después no cambia una contraseña existente. Para cambios de backend, ejecutar el build de API o `npx tsc -w -p apps/api/tsconfig.json` en otra terminal.

La instalación local realizada para este trabajo tiene su configuración en `.env`, con una contraseña generada y excluida de los paquetes. La base local de desarrollo se vinculó al historial del POS durante la configuración de sincronización. Para iniciar sesión se usan las cuentas y contraseñas del POS importado; las variables ADMIN_* solo sirven para crear una base nueva. El usuario MySQL local tiene permisos sobre las bases de desarrollo y pruebas. Las credenciales administrativas del MySQL instalado para esta prueba se guardan en `.local/mysql-admin.env`, fuera de los paquetes.

## Pasar datos del escritorio a MySQL

La versión web empieza con una base vacía y una sucursal principal. El importador es opcional y **lee** el SQLite original sin modificarlo. Requiere una copia actualizada del POS y una base MySQL destino sin productos, clientes, ventas, créditos ni apartados. No mezcla bases existentes.

Con el POS de escritorio cerrado, copiar su base a una ubicación de respaldo. Revisar los datos de conexión en `.env` y ejecutar:

```bash
npm run db:import -- --source /ruta/al/respaldo/dianaly.sqlite
```

Se conservan IDs, folios, usuarios y sus hashes de contraseña. Los accesos de la base importada sustituyen al administrador inicial. El importador valida las referencias antes de confirmar la transacción. Verificar ventas, saldos, inventario y corte después de importar. Si la copia es antigua, actualizar primero usando el POS de escritorio sobre una copia de respaldo.

## Publicar en Hostinger

Se necesitan **dos aplicaciones Node.js** y una base MySQL. Validar los límites del plan y que permita Next.js y NestJS. No es una exportación estática para FTP. El plan administrado debe permitir la conexión desde la app NestJS a MySQL.

Generar los paquetes después de probar y compilar:

```bash
npm run build
npm run package:hostinger
```

En `release/` se generan dos ZIP independientes y un ZIP con el código fuente completo. No contienen `.env`, `node_modules`, SQLite ni los datos del negocio.

### 1. API NestJS

- Crear una app Node.js en `api-admin.dianalybeautystore.com` y cargar `dianaly-api-hostinger.zip`.
- Usar Node.js 22 o 24. Instalación `npm ci`, build `npm run build`, inicio `npm start`.
- Definir `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `PUBLIC_ORIGIN=https://pos.tudominio.com`, `COOKIE_SECURE=true`, `API_HOST=0.0.0.0` y las variables `ADMIN_*` para el primer alta. No definir `API_PORT` en Hostinger; la API utiliza el `PORT` asignado por el proveedor. Activar `DB_SSL=true` para MySQL con TLS y certificado válido. Para `caching_sha2_password` sin TLS, proporcionar la clave pública confiable del servidor en un archivo indicado por `DB_SERVER_PUBLIC_KEY`; no se habilita recuperación de claves públicas desde una red no confiable.
- Ejecutar `npm run db:migrate` desde la terminal de la aplicación con esas variables definidas. Alternativamente, aplicar el esquema y el alta inicial mediante una terminal segura con conexión a esa base. La aplicación requiere las tablas antes de atender operaciones.
- Comprobar `https://api-pos.tudominio.com/api/health`.

### 2. Interfaz Next.js

- Crear otra app Node.js en `admin.dianalybeautystore.com` y cargar `dianaly-admin-hostinger.zip`.
- Definir `API_INTERNAL_URL=https://api-pos.tudominio.com` **antes del build**.
- Instalación `npm ci`, build `npm run build`, inicio `npm start`. El proceso utiliza el `PORT` asignado por el proveedor.
- Habilitar HTTPS en ambos dominios. El navegador usa `/api` en el mismo dominio del POS y Next.js reenvía las peticiones a NestJS. Las credenciales MySQL se configuran exclusivamente en la API.
- Probar inicio de sesión, venta, abono, cancelación, ticket y corte antes de abrirlo al personal.

Si se publica desde GitHub, configurar `apps/api` y `apps/web` como raíces de sus respectivas apps y contemplar los workspaces del repositorio. Los ZIP independientes simplifican el despliegue si el panel no admite monorepos.

Guías oficiales: [Node.js en Hostinger](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) y [MySQL con Node.js](https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/).

## Operación web

- Cada navegador tiene su sesión propia en cookie HttpOnly, SameSite Strict y Secure en producción. Las sesiones viven en MySQL, caducan a las 8 horas y se comprueba que el usuario siga activo.
- Cada operación de escritura se ejecuta en una transacción. Las escrituras se serializan mediante un bloqueo de fila para preservar stock, saldos y folios entre usuarios o instancias.
- Las operaciones llevan una clave de idempotencia. Si la misma petición se reenvía con la misma clave, no se duplica. El navegador no reintenta automáticamente cobros después de un fallo de red; consultar Ventas antes de volver a cobrar si hubo una respuesta incierta.
- Se conserva el control de administrador y las restricciones de sucursal del servidor. Los archivos Excel se descargan al navegador. Los reportes PDF abren impresión y permiten «Guardar como PDF».
- Los tickets abren el diálogo de impresión del navegador. La elección de impresora y el guardado como PDF se realizan ahí. La impresión silenciosa ESC/POS y la apertura del cajón de Electron necesitan un agente local adicional y no forman parte de esta versión.
- Se necesita conexión al servidor. La sincronización online con Electron está disponible. El servidor es la autoridad, las vistas se actualizan cada cinco segundos y el cliente conserva una caché y un diario de peticiones separado. Las cajas preparadas pueden registrar ventas normales sin conexión; créditos, apartados y abonos requieren conexión.
- «Tarjeta» registra el método de cobro como en el POS actual. Esta versión no agrega cargos automáticos mediante Stripe ni sincronización con una tienda de comercio electrónico independiente.
- Configurar respaldos MySQL automáticos y comprobar su restauración antes de usar datos reales. Hostinger y sus credenciales de producción se configuran al contratar el servicio.

## Verificación

```bash
npm test
npm run build
npm audit
# Con la aplicación encendida y Chromium instalado:
npx playwright install chromium
npm run test:browser
```

Las pruebas usan `dianaly_web_test`, que debe existir y ser exclusiva para pruebas. `test:browser` usa la base local configurada, crea registros de prueba y elimina esos registros al terminar. Para evitar consumir folios de operación real, ejecutarlo solamente en un entorno de pruebas.

## Estructura

- `apps/web`: Next.js, interfaz del POS, cliente HTTP y documentos de impresión.
- `apps/api`: NestJS, sesiones, validación, transacciones y reglas de operación.
- `database/schema.sql`: esquema MySQL y vistas financieras.
- `tools/migrate.cjs`: alta del esquema y administrador.
- `tools/import-sqlite.cjs`: importación opcional y no destructiva desde escritorio.
- `tests`: regresiones financieras, sesiones, concurrencia, CSV y navegador.

El dominio en `apps/api/src/domain/pos.cjs` se adapta de las reglas del POS y utiliza consultas asíncronas MySQL. La capa `database/mysql.cjs` conserva las expresiones SQL heredadas y convierte funciones específicas a MySQL; no ejecuta SQLite en producción. `tools/port-domain.cjs` y `extract-schema.cjs` son herramientas de migración inicial. No volver a ejecutarlas sobre cambios manuales sin revisar la salida.

## Sincronización con el POS de escritorio

En el POS local, usar el botón «Modo local» / «Conectado a web» de la esquina inferior derecha. La configuración requiere administración del equipo local y una cuenta administradora del servidor. Para pruebas en esta computadora la dirección es `http://127.0.0.1:3001`; en Hostinger debe usarse HTTPS.

La vinculación activa operaciones centralizadas. Electron envía las mismas operaciones a NestJS que utiliza la web; MySQL valida permisos y confirma la transacción. La caja autorizada reserva su folio de sucursal en SQLite antes de enviar la venta; el servidor valida su propietario y consecutivo. SQLite conserva el diario de peticiones y una caché de consultas en `dianaly-sync.sqlite`, separado del archivo histórico `dianaly.sqlite`. Las credenciales no se guardan en el archivo de configuración. La sesión caduca a las ocho horas.

Un movimiento sin respuesta queda pendiente con una referencia estable. Se reintenta al reconectar o al pulsar «Sincronizar ahora». El servidor devuelve el resultado previo si ya lo había procesado. Se permiten más ventas normales offline de la misma caja; otras operaciones y el cambio de servidor se bloquean mientras haya pendientes. Al recuperarse una petición, la interfaz se recarga para descartar un formulario antiguo y avisa que se revise Ventas antes de cobrar otra vez. La reimpresión se realiza desde Ventas si la respuesta original se perdió.

El identificador del servidor impide reenviar una petición a otra base por error. Los usuarios y sucursales se validan en el servidor para cada solicitud. Tanto la web como el cliente detectan cambios por revisión y actualizan productos, ventas, clientes, créditos, apartados y cortes sin reiniciar la aplicación. Los tickets del cliente de escritorio siguen usando su impresora local con los datos autorizados del servidor.

La importación desde SQLite es únicamente para la vinculación inicial, con respaldo y destino vacío. Una vez activado el modo centralizado, los respaldos y la migración hacia Hostinger deben partir de **MySQL**, que ya contiene las operaciones nuevas. La base SQLite histórica no es una réplica completa de esas nuevas operaciones. Volver al modo local abre esa base anterior de manera independiente y sus cambios no se mezclan automáticamente con el servidor.

Al publicar en Hostinger, mover primero la base MySQL completa, incluyendo `web_sync_state`, `web_operations`, `folio_series`, `folio_terminals`, `folio_issues` y los folios. Confirmar que no existan peticiones pendientes y cambiar la vinculación al nuevo dominio desde el control de sincronización. Si se restaura la misma base, su identificador se conserva. No crear otra base vacía y conectar clientes que ya están operando.

Para probar la integración de escritorio: ejecutar `node --test tests/sync.cjs` dentro de `../maquillaje-pos`. Sus pruebas usan perfiles temporales, no la base real del negocio.

### Preparar una caja para vender sin conexión

Con conexión y sesión administradora, abrir el control de sincronización, seleccionar la sucursal y pulsar «Autorizar esta caja». Solo una computadora puede poseer la serie de una sucursal; el navegador usa WEB. Para trasladarla, sincronizar pendientes y liberar la caja anterior antes de autorizar otra. No copiar el perfil de Electron a otro equipo.

El último acceso online autoriza ocho horas de uso sin conexión. Se conserva un hash de contraseña y, si el sistema lo permite, una sesión cifrada por Electron. Las ventas normales guardan folio, fecha, precios, pagos y ticket localmente y se reenvían sin duplicarse. Los créditos, abonos, apartados, devoluciones y cambios administrativos requieren conexión. Un conflicto del servidor conserva el pendiente y bloquea nuevos cobros hasta resolverlo.
