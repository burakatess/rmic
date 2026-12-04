import { nextCounterValue } from '../../common/util/sequential-id';
import { computePeriodCode } from './period-code.util';

/** Manuel ve planlanmış testler kontrol ve yıl bazında aynı sayacı kullanır. */
export async function nextTestCode(
    db: Parameters<typeof nextCounterValue>[0],
    controlId: string,
    controlCode: string,
    year: number,
): Promise<string> {
    return (await nextTestIdentity(db, controlId, controlCode, year)).testNo;
}

export async function nextTestIdentity(
    db: Parameters<typeof nextCounterValue>[0],
    controlId: string,
    controlCode: string,
    year: number,
) {
    const testSequence = await nextCounterValue(db, `test-code:${controlId}:${year}`);
    return { testSequence, testNo: `${computePeriodCode(controlCode, year)}-T${testSequence}` };
}
