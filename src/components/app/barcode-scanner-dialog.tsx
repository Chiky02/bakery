"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type BarcodeDetectorLike = {
  detect(source: CanvasImageSource | ImageBitmap): Promise<Array<{ rawValue: string }>>;
};
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

function crearDetector(): BarcodeDetectorLike | null {
  const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return Ctor ? new Ctor() : null;
}

function soportaEscaneo(): boolean {
  return "mediaDevices" in navigator && "BarcodeDetector" in window;
}

const soloDigitos = (raw: string) => raw.replace(/\D/g, "");

export function BarcodeScannerDialog({
  formato,
  onDetectado,
  onCerrar,
}: {
  formato: 13 | 14;
  onDetectado: (codigo: string) => void;
  onCerrar: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDetectadoRef = useRef(onDetectado);
  const [error, setError] = useState(() =>
    typeof window !== "undefined" && !soportaEscaneo()
      ? "Este navegador no permite escaneo directo. Usa la foto o escribe el código."
      : "",
  );

  useEffect(() => {
    onDetectadoRef.current = onDetectado;
  });

  useEffect(() => {
    const video = videoRef.current;
    const detector = crearDetector();
    if (!video || !detector || !soportaEscaneo()) return;

    let stream: MediaStream | null = null;
    let frame: number | null = null;
    let activo = true;

    async function iniciar() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!activo) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video!.srcObject = stream;
        await video!.play();

        const scan = async () => {
          if (!activo) return;
          try {
            const codes = await detector!.detect(video!);
            const hit = codes.map((c) => soloDigitos(c.rawValue)).find((d) => d.length === formato);
            if (hit) {
              onDetectadoRef.current(hit);
              return;
            }
          } catch {
            // El siguiente frame vuelve a intentar la detección.
          }
          frame = requestAnimationFrame(() => void scan());
        };
        await scan();
      } catch (cause) {
        setError(cause instanceof Error ? `No se pudo abrir la cámara: ${cause.message}` : "No se pudo abrir la cámara.");
      }
    }

    void iniciar();

    return () => {
      activo = false;
      if (frame != null) cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    };
  }, [formato]);

  async function scanFoto(file: File) {
    setError("");
    const detector = crearDetector();
    if (!detector) {
      setError("Este navegador no admite lectura de fotos. Escribe el código manualmente.");
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const codes = await detector.detect(bitmap);
      bitmap.close();
      const hit = codes.map((c) => soloDigitos(c.rawValue)).find((d) => d.length === formato);
      if (!hit) {
        setError(`No se encontró un código EAN ${formato} en la foto.`);
        return;
      }
      onDetectadoRef.current(hit);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo leer la foto.");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={`Escanear EAN ${formato}`}>
      <div className="w-full max-w-md rounded-lg bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-stone-900">Escanear EAN {formato}</h2>
            <p className="text-xs text-stone-500">Acerca el código de {formato} dígitos al centro.</p>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={onCerrar} aria-label="Cerrar escáner">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <video ref={videoRef} className="aspect-[4/3] w-full rounded-md bg-stone-950 object-cover" muted playsInline />
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-stone-300 px-3 py-2 text-sm font-medium hover:bg-stone-50">
            <Camera className="h-4 w-4" />
            Tomar foto
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void scanFoto(file);
                event.target.value = "";
              }}
            />
          </label>
          <Button type="button" variant="ghost" onClick={onCerrar}>Cancelar</Button>
        </div>
      </div>
    </div>
  );
}
