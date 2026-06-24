export function nowIso(): string {
  return new Date().toISOString();
}

let lastTimestampBase = "";
let sameTimestampCount = 0;

export function timestampId(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const padMs = (value: number) => String(value).padStart(3, "0");
  const base = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
    padMs(date.getMilliseconds())
  ].join("");
  if (base === lastTimestampBase) {
    sameTimestampCount += 1;
  } else {
    lastTimestampBase = base;
    sameTimestampCount = 0;
  }
  return sameTimestampCount === 0 ? base : `${base}-${sameTimestampCount}`;
}

export function addMinutesIso(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

export function isExpired(iso?: string): boolean {
  if (!iso) return true;
  return new Date(iso).getTime() <= Date.now();
}
