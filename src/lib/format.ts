export const money = (value: number | string | null | undefined) =>
  new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 2 }).format(Number(value || 0));
export const dateLabel = (value: string) =>
  new Intl.DateTimeFormat('es-CR', { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00`));
export const today = () => new Date().toISOString().slice(0, 10);
