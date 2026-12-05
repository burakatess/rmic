/** Bir kontrolün yıllık planlama kimliği. */
export function computePeriodCode(controlCode: string, year: number): string {
    return `${year}-${controlCode}`;
}
