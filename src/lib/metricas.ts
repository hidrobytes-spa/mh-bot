/** Contadores simples expuestos en /metrics (formato texto Prometheus). Sin etiquetas con datos de usuarios. */
const contadores = new Map<string, number>();

export const metricas = {
  inc(nombre: string, n = 1): void { contadores.set(nombre, (contadores.get(nombre) ?? 0) + n); },
  get(nombre: string): number { return contadores.get(nombre) ?? 0; },
  reiniciar(): void { contadores.clear(); },
  prometheus(prefijo = 'mh_bot'): string {
    const lineas: string[] = [];
    for (const [k, v] of contadores) lineas.push(`# TYPE ${prefijo}_${k}_total counter`, `${prefijo}_${k}_total ${v}`);
    lineas.push(`# TYPE ${prefijo}_uptime_seconds gauge`, `${prefijo}_uptime_seconds ${Math.round(process.uptime())}`);
    return lineas.join('\n') + '\n';
  },
};
