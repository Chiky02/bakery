const key = (panaderiaId: string) => `sissa-turno-${panaderiaId}`;

export function saveTurnoAbierto(panaderiaId: string, abierto: boolean) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(key(panaderiaId), abierto ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function loadTurnoAbierto(panaderiaId: string): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(key(panaderiaId)) === "1";
  } catch {
    return false;
  }
}
