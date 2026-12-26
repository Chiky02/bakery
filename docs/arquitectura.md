# Arquitectura operativa

## Componentes

- Next.js 16: interfaz, APIs y autenticación por cookies.
- Supabase Auth: cuentas y sesiones.
- PostgreSQL/Supabase: datos multitenant, RLS, inventario y RPC transaccionales.
- OCR externo opcional: OpenAI o Gemini para recepciones.
- Hub local opcional: cola de cocina en cada equipo.
- PWA/offline: caché de pantallas ya visitadas, sesión local y ventas pendientes. Sin red no se redirige al login.
- Venta por peso: `productos.venta_por_peso` y cantidad decimal.
- Mayorista y cartera: pedidos con reserva de stock, despacho y saldo del cliente.

## Límites de responsabilidad

- `src/app`: rutas y pantallas.
- `src/lib`: permisos, formato, OCR, contexto API y lógica reusable.
- `src/app/api`: validación, autorización y orquestación.
- `supabase/migrations`: esquema, RLS, RPC y operaciones que requieren transacción.

Las operaciones que afectan varias tablas deben implementarse como RPC PostgreSQL. Ejemplos: producción, recepción, ajuste de stock y cierre de caja.

## Inventario

- `productos.stock` siempre se expresa en la unidad base del producto.
- `factor_presentacion_base` convierte una presentación recibida a stock base.
- `ajustar_stock` es la única entrada permitida para modificar stock.
- `stock_movimientos` conserva cantidad, saldo y referencia.
- `insumo_lotes` mantiene saldo de lotes recibidos.
- La producción consume lotes por FEFO: menor vencimiento primero, luego FIFO.
- `insumo_consumos` vincula tanda, insumo y lote para anulación exacta.

## Multitenancy

Toda tabla operativa almacena `panaderia_id` o se relaciona con una tabla que lo conserva. RLS usa `is_member` y las RPC validan nuevamente el negocio antes de mutar datos. Los endpoints públicos validan el slug del negocio, los límites de fecha, tamaño y rate limits.

## Flujo de producción

1. La receta guarda consumo por unidad en la unidad base del insumo.
2. `registrar_produccion_lote` procesa varias producciones en una transacción.
3. Se valida todo el stock antes de consumir.
4. Sube el stock del producto producido y registra su rendimiento.
5. Descuenta insumos, aplicando la merma configurada.
6. Asigna consumo por lote FEFO.
7. Al anular, revierte producto, insumos y lotes en una sola transacción.
