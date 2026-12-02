import api from '@/lib/api';
import { planningApi } from '@/lib/planning-api';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { request: jest.fn().mockResolvedValue({}) } }));

describe('planningApi.planDraftItems', () => {
    it('taslak kaydını kurum kapsamıyla gönderir (takvim/dağılım/ekip ekranları 403 vermesin)', async () => {
        await planningApi.planDraftItems(2027, 3, [{ controlId: 'c1', inScope: true }]);
        expect(api.request).toHaveBeenCalledWith('/controls/annual-plan/2027/draft/items?scope=ORG', { method: 'POST', body: { expectedRevision: 3, items: [{ controlId: 'c1', inScope: true }] } });
    });
});
