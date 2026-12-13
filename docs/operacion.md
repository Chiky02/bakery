# Operación y recuperación

## Variables de entorno

Partir de `.env.example`. Las claves `SUPABASE_SERVICE_ROLE_KEY` y `OCR_API_KEY` solo pertenecen al servidor. No deben exponerse con prefijo `NEXT_PUBLIC_`.

## Comprobaciones

- `npm audit`
- `npm run lint`
- `npm test`
- `npm run test:e2e`
- `npm run build`
- `GET /api/health`

El endpoint de salud devuelve `200` cuando configuración y conexión a Supabase están disponibles. En despliegue debe configurarse como health check externo sin exponer secretos.

## Despliegue

1. Ejecutar lint, pruebas, auditoría y build.
2. Aplicar migraciones con `npm run db:push`.
3. Confirmar la versión de esquema con `npm run db:status`.
4. Desplegar la aplicación.
5. Probar `/api/health`, login, venta, recepción y producción.

No desplegar código que dependa de una migración antes de que la migración esté aplicada.

## Respaldo y restauración

- Habilitar backups y point-in-time recovery en Supabase.
- Probar restauración al menos una vez al mes en otro proyecto o entorno.
- Antes de una migración importante, registrar timestamp y versión de migración.
- Para restaurar: crear entorno nuevo, restaurar backup, aplicar migraciones posteriores, ejecutar smoke E2E y verificar conteos de negocio, stock y movimientos.

No restaurar sobre producción como primer intento si existe una alternativa aislada.

## Incidente de stock

1. Evitar nuevos ajustes, ventas o recepciones del producto afectado.
2. Comparar `productos.stock` con `stock_movimientos` y saldo de `insumo_lotes`.
3. Identificar la última referencia válida por recepción, producción, venta o anulación.
4. Corregir con un movimiento `ajuste` que deje explicación y responsable.
5. Nunca actualizar `productos.stock` directamente.
6. Registrar causa y prueba preventiva.

## Incidente OCR

OCR puede degradarse sin detener recepciones. Revisar cuota, modelo y llave en el proveedor; continuar carga manual. No reintentar automáticamente documentos idénticos sin control de costo.

## Incidente offline

El cliente mantiene ventas y comandas pendientes. Antes de borrar datos del navegador, confirmar que la cola esté vacía o exportar evidencia. La sincronización usa identificadores de cliente para evitar duplicados.
