import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import NewControlPage from '@/app/(dashboard)/controls/new/page';
import { ToastProvider } from '@/components/ui/Toast';
import api from '@/lib/api';

jest.mock('next/navigation', () => ({
    useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
    useSearchParams: () => new URLSearchParams('year=2027'),
}));

jest.mock('@/lib/api', () => ({
    __esModule: true,
    default: {
        getUserChoices: jest.fn().mockResolvedValue([]),
        getGmys: jest.fn().mockResolvedValue([{ id: 'gmy-1', name: 'Test GMY', isActive: true }]),
        getDirectorates: jest.fn().mockResolvedValue([{ id: 'dir-1', name: 'Test Direktörlüğü', isActive: true, gmyId: 'gmy-1', gmyUnit: { name: 'Test GMY', isActive: true } }]),
        createControl: jest.fn(() => new Promise(() => undefined)),
    },
}));

describe('Yeni kontrol kayıt güvenliği', () => {
    it('Due Date göstermez ve plan kapsamı oluşana kadar salt okunur Pasif durumunu gösterir', async () => {
        render(<ToastProvider><NewControlPage /></ToastProvider>);

        expect(await screen.findByLabelText('Kontrol durumu')).toHaveTextContent('Pasif');
        expect(screen.queryByText(/Due Date/i)).not.toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: /Durum/i })).not.toBeInTheDocument();
    });

    it('çift tıklamada yalnız bir create isteği gönderir', async () => {
        render(<ToastProvider><NewControlPage /></ToastProvider>);
        fireEvent.change(screen.getByLabelText('Kontrol adı'), { target: { value: 'Ayrıcalıklı Hesap' } });
        fireEvent.change(screen.getByPlaceholderText('Kontrolün kapsamı ve amacını detaylandırın...'), { target: { value: 'Ayrıcalıklı Hesap Gözden Geçirmesi' } });
        const option = await screen.findByRole('option', { name: 'Test Direktörlüğü' });
        fireEvent.change(option.parentElement as HTMLSelectElement, { target: { value: 'dir-1' } });

        const save = screen.getByRole('button', { name: 'Kaydet' });
        fireEvent.click(save);
        fireEvent.click(save);

        await waitFor(() => expect(api.createControl).toHaveBeenCalledTimes(1));
        expect(api.createControl).toHaveBeenCalledWith(expect.objectContaining({ planningYear: 2027, name: 'Ayrıcalıklı Hesap', description: 'Ayrıcalıklı Hesap Gözden Geçirmesi', directorateId: 'dir-1' }));
        expect(api.createControl).toHaveBeenCalledWith(expect.not.objectContaining({
            dueDate: expect.anything(),
            status: expect.anything(),
            isActive: expect.anything(),
        }));
        expect((api.createControl as jest.Mock).mock.calls[0][0]).not.toHaveProperty('controlId');
        expect(save).toBeDisabled();
    });
});
