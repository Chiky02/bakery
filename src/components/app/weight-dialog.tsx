"use client";

import { useEffect, useState } from "react";
import type { Producto } from "@/types";
import { formatCOP } from "@/lib/format";
import { lineSubtotal, normalizeSaleQty } from "@/lib/venta-cantidad";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardTitle } from "@/components/ui/card";

type SerialPortLike = {
  open: (opts: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
};

function parseWeight(text: string): number | null {
  const match = text.replace(",", ".").match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function WeightDialog({
  producto,
  onCancel,
  onConfirm,
}: {
  producto: Producto;
  onCancel: () => void;
  onConfirm: (peso: number) => void;
}) {
  const unidad = producto.unidad_peso === "lb" ? "lb" : "kg";
  const [peso, setPeso] = useState("");
  const [msg, setMsg] = useState("");
  const [reading, setReading] = useState(false);
  const qty = normalizeSaleQty(Number(peso.replace(",", ".")), true);
  const serialOk = typeof navigator !== "undefined" && "serial" in navigator;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  async function leerBascula() {
    const serial = (navigator as Navigator & { serial?: { requestPort: () => Promise<SerialPortLike> } })
      .serial;
    if (!serial) {
      setMsg("Este navegador no lee báscula USB/serial. Escribe el peso.");
      return;
    }
    setReading(true);
    setMsg("Acerca o conecta la báscula y espera la lectura…");
    let port: SerialPortLike | null = null;
    try {
      port = await serial.requestPort();
      await port.open({ baudRate: 9600 });
      const reader = port.readable?.getReader();
      if (!reader) throw new Error("Sin datos");
      const decoder = new TextDecoder();
      let buf = "";
      const started = Date.now();
      while (Date.now() - started < 8000) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const found = parseWeight(buf);
        if (found) {
          setPeso(String(found));
          setMsg(`Lectura: ${found} ${unidad}`);
          break;
        }
      }
      reader.releaseLock();
    } catch {
      setMsg("No se leyó la báscula. Escribe el peso a mano.");
    } finally {
      try {
        await port?.close();
      } catch {
        /* ignore */
      }
      setReading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-stone-900/40 p-4 sm:items-center">
      <Card className="w-full max-w-sm space-y-3 shadow-lg">
        <CardTitle>Peso de {producto.nombre}</CardTitle>
        <p className="text-sm text-stone-500">
          Precio {formatCOP(producto.precio)} / {unidad}. El total se calcula con el peso.
        </p>
        <Input
          autoFocus
          inputMode="decimal"
          placeholder={`Peso en ${unidad}`}
          value={peso}
          onChange={(e) => setPeso(e.target.value)}
        />
        {qty != null && (
          <p className="text-sm font-medium text-orange-800">
            {qty} {unidad} · {formatCOP(lineSubtotal(producto.precio, qty))}
          </p>
        )}
        {msg && <p className="text-xs text-stone-500">{msg}</p>}
        <div className="flex flex-wrap gap-2">
          {serialOk && (
            <Button type="button" variant="secondary" disabled={reading} onClick={() => void leerBascula()}>
              {reading ? "Leyendo…" : "Leer báscula"}
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={qty == null}
            onClick={() => qty != null && onConfirm(qty)}
          >
            Agregar
          </Button>
        </div>
      </Card>
    </div>
  );
}
