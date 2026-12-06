import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const {
    mockGetRedirectResult,
    mockOnAuthStateChanged,
    mockSignInWithEmailAndPassword,
    mockSignInWithPopup,
    mockSignInWithRedirect,
    mockSignOut,
    mockCollection,
    mockDoc,
    mockSetDoc,
    mockDeleteDoc,
    mockOnSnapshot,
    mockWriteBatch,
    mockBatchSet,
    mockBatchCommit,
} = vi.hoisted(() => {
    const batchSet = vi.fn();
    const batchCommit = vi.fn().mockResolvedValue();
    return {
        mockGetRedirectResult: vi.fn().mockResolvedValue(null),
        mockOnAuthStateChanged: vi.fn(),
        mockSignInWithEmailAndPassword: vi.fn(),
        mockSignInWithPopup: vi.fn(),
        mockSignInWithRedirect: vi.fn(),
        mockSignOut: vi.fn(),
        mockCollection: vi.fn((_db, ...segments) => ({ path: segments.join('/') })),
        mockDoc: vi.fn((_db, ...segments) => ({ path: segments.join('/'), id: segments[segments.length - 1] })),
        mockSetDoc: vi.fn().mockResolvedValue(),
        mockDeleteDoc: vi.fn().mockResolvedValue(),
        mockOnSnapshot: vi.fn(() => vi.fn()),
        mockBatchSet: batchSet,
        mockBatchCommit: batchCommit,
        mockWriteBatch: vi.fn(() => ({
            set: batchSet,
            commit: batchCommit,
        })),
    };
});

vi.mock('firebase/app', () => ({
    initializeApp: vi.fn(() => ({ name: 'mock-app' })),
    getApps: vi.fn(() => [{ name: 'mock-app' }]),
}));

vi.mock('firebase/auth', () => ({
    getAuth: vi.fn(() => ({ name: 'mock-auth' })),
    GoogleAuthProvider: vi.fn(function MockGoogleProvider() {
        this.setCustomParameters = vi.fn();
    }),
    getRedirectResult: mockGetRedirectResult,
    onAuthStateChanged: mockOnAuthStateChanged,
    signInWithEmailAndPassword: mockSignInWithEmailAndPassword,
    signInWithPopup: mockSignInWithPopup,
    signInWithRedirect: mockSignInWithRedirect,
    signOut: mockSignOut,
}));

vi.mock('firebase/firestore', () => ({
    getFirestore: vi.fn(() => ({ name: 'mock-db' })),
    collection: mockCollection,
    doc: mockDoc,
    setDoc: mockSetDoc,
    deleteDoc: mockDeleteDoc,
    onSnapshot: mockOnSnapshot,
    writeBatch: mockWriteBatch,
}));

import App from '../App';
import PublicLanding from '../pages/PublicLanding';
import {
    INITIAL_SERVICES_SEED,
    abrirWhatsApp,
    agendarHorario,
    enviarOrcamentoWhatsApp,
    formatCurrency,
} from '../utils/constants';

describe('App CRUD de Serviços, Landing Page e Utilitários', () => {
    let authCallback;
    let servicesSnapshotCallback;

    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        window.location.hash = '#/';
        vi.stubEnv('VITE_ADMIN_EMAIL', 'rosy.real@gmail.com');
        authCallback = null;
        servicesSnapshotCallback = null;

        mockGetRedirectResult.mockResolvedValue(null);
        mockOnAuthStateChanged.mockImplementation((_auth, cb) => {
            authCallback = cb;
            return vi.fn();
        });
        mockOnSnapshot.mockImplementation((ref, maybeOptionsOrCb, maybeCb) => {
            const cb = typeof maybeOptionsOrCb === 'function' ? maybeOptionsOrCb : maybeCb;
            if (ref?.path?.endsWith('salon_services') && cb) {
                servicesSnapshotCallback = cb;
                cb({
                    empty: false,
                    metadata: { fromCache: false, hasPendingWrites: false },
                    docs: INITIAL_SERVICES_SEED.map((item) => ({
                        id: item.id,
                        data: () => ({ ...item }),
                    })),
                });
            }
            return vi.fn();
        });
        mockSetDoc.mockResolvedValue();
        mockDeleteDoc.mockResolvedValue();
        mockBatchCommit.mockResolvedValue();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    describe('Utilitários (constants.js)', () => {
        it('formata valores monetários e monta links do WhatsApp corretamente', () => {
            expect(formatCurrency(50)).toBe('50,00');
            expect(formatCurrency('150.5')).toBe('150,50');
            expect(formatCurrency(undefined)).toBe('0,00');

            abrirWhatsApp('Botox', '5585999999999');
            expect(window.open).toHaveBeenLastCalledWith(
                expect.stringContaining('phone=5585999999999'),
                '_blank',
                'noopener,noreferrer'
            );

            agendarHorario('5585999999999');
            expect(window.open).toHaveBeenLastCalledWith(
                expect.stringContaining(encodeURIComponent('agendar um horário')),
                '_blank',
                'noopener,noreferrer'
            );

            enviarOrcamentoWhatsApp([
                { name: 'Corte', price: 30 },
                { name: 'Escova', price: 25 },
            ]);
            expect(window.open).toHaveBeenLastCalledWith(
                expect.stringContaining(encodeURIComponent('R$ 55,00')),
                '_blank',
                'noopener,noreferrer'
            );
        });
    });

    describe('PublicLanding - Filtros e Simulação de Pacote', () => {
        it('oculta serviços inativos, filtra por busca/categoria e simula pacote selecionando apenas o serviço clicado', async () => {
            const sampleServices = [
                { id: 's1', name: 'Corte', price: 30, category: 'Corte & Finalização', active: true, featured: false },
                { id: 's2', name: 'Botox', price: 80, category: 'Alisamento & Redução', active: true, featured: true },
                { id: 's3', name: 'Serviço Oculto', price: 99, category: 'Tratamentos', active: false, featured: false },
            ];
            const user = userEvent.setup();

            render(
                <PublicLanding
                    services={sampleServices}
                    isLoadingData={false}
                    salonSettings={{ promoBannerText: 'Banner Teste', whatsappNumber: '5585986344404' }}
                    onNavigateAdmin={vi.fn()}
                    isAdminAuthenticated={false}
                />
            );

            expect(screen.getByText('Corte')).toBeInTheDocument();
            expect(screen.getByText('Botox')).toBeInTheDocument();
            expect(screen.queryByText('Serviço Oculto')).not.toBeInTheDocument();

            const simulateButtons = screen.getAllByRole('button', { name: /simular pacote com este serviço/i });
            expect(simulateButtons).toHaveLength(2);

            await user.click(simulateButtons[0]);

            expect(screen.getByText('R$ 30,00')).toBeInTheDocument();
            expect(screen.getByText('(Corte)')).toBeInTheDocument();
            expect(screen.getAllByRole('button', { name: /adicionado à simulação/i })).toHaveLength(1);

            await user.click(screen.getByRole('button', { name: /consultar pacote/i }));
            expect(window.open).toHaveBeenCalledWith(
                expect.stringContaining(encodeURIComponent('R$ 30,00')),
                '_blank',
                'noopener,noreferrer'
            );

            await user.type(screen.getByPlaceholderText('Buscar serviço...'), 'Botox');
            expect(screen.queryByText('Corte')).not.toBeInTheDocument();
            expect(screen.getByText('Botox')).toBeInTheDocument();
        });
    });

    describe('App - CRUD Admin e Resiliência do Firebase', () => {
        it('não autentica usuário Google não autorizado no onAuthStateChanged', () => {
            window.location.hash = '#/admin';
            render(<App />);

            act(() => {
                authCallback?.({
                    email: 'nao.autorizado@gmail.com',
                    isAnonymous: false,
                    providerData: [{ providerId: 'google.com' }],
                });
            });

            expect(screen.getByText('Acesso do Proprietário')).toBeInTheDocument();
        });

        it('processa retorno autorizado e não autorizado de signInWithRedirect via getRedirectResult', async () => {
            mockGetRedirectResult.mockResolvedValueOnce({
                user: { email: 'rosy.real@gmail.com' },
            });
            render(<App />);

            expect(await screen.findByText('Gerenciador de Preços')).toBeInTheDocument();
            expect(window.location.hash).toBe('#/admin');

            mockGetRedirectResult.mockResolvedValueOnce({
                user: { email: 'intruso@gmail.com' },
            });
            mockSignOut.mockResolvedValueOnce();
            window.location.hash = '#/admin';

            render(<App />);
            await waitFor(() => {
                expect(mockSignOut).toHaveBeenCalledTimes(1);
            });
            expect(
                await screen.findByText('Acesso negado. O e-mail intruso@gmail.com não tem permissão de administrador.')
            ).toBeInTheDocument();
        });

        it('adiciona, edita individualmente sem afetar outros serviços e remove serviço', async () => {
            window.location.hash = '#/admin';
            const user = userEvent.setup();
            render(<App />);

            act(() => {
                authCallback?.({
                    email: 'rosy.real@gmail.com',
                    isAnonymous: false,
                    providerData: [{ providerId: 'google.com' }],
                });
            });

            expect(await screen.findByText('Gerenciador de Preços')).toBeInTheDocument();
            expect(screen.getByText('Corte')).toBeInTheDocument();
            expect(screen.getByText('Hidratação')).toBeInTheDocument();

            // 1. Adicionar novo serviço
            await user.click(screen.getByRole('button', { name: /novo serviço/i }));
            const modalForm = screen.getByText('Adicionar Novo Serviço').closest('div').parentElement.parentElement;
            await user.type(within(modalForm).getByPlaceholderText('Ex: Hidratação + Escova'), 'Cronograma Capilar');
            const modalPriceInput = within(modalForm).getByDisplayValue('50');
            await user.clear(modalPriceInput);
            await user.type(modalPriceInput, '140');
            await user.click(within(modalForm).getByRole('button', { name: /^salvar$/i }));

            await waitFor(() => {
                expect(screen.getByText('Cronograma Capilar')).toBeInTheDocument();
            });
            expect(mockSetDoc).toHaveBeenCalledWith(
                expect.objectContaining({ path: expect.stringContaining('servico-') }),
                expect.objectContaining({ name: 'Cronograma Capilar', price: 140 })
            );

            // 2. Editar preço rápido de apenas UM serviço (Corte) e verificar que Hidratação continua 30
            const corteRow = screen.getByText('Corte').closest('tr');
            const cortePriceInput = within(corteRow).getByRole('spinbutton');
            await user.clear(cortePriceInput);
            await user.type(cortePriceInput, '45');
            await user.click(within(corteRow).getByRole('button', { name: /salvar/i }));

            await waitFor(() => {
                expect(mockSetDoc).toHaveBeenCalledWith(
                    expect.objectContaining({ id: 'servico-01-corte' }),
                    expect.objectContaining({ id: 'servico-01-corte', price: 45 }),
                    { merge: true }
                );
            });

            const hidratacaoRow = screen.getByText('Hidratação').closest('tr');
            expect(within(hidratacaoRow).getByRole('spinbutton')).toHaveValue(30);

            // 3. Remover o serviço criado
            const cronogramaRow = screen.getByText('Cronograma Capilar').closest('tr');
            await user.click(within(cronogramaRow).getByTitle('Excluir Serviço'));
            await user.click(screen.getByRole('button', { name: /sim, excluir/i }));

            await waitFor(() => {
                expect(screen.queryByText('Cronograma Capilar')).not.toBeInTheDocument();
            });
            expect(mockDeleteDoc).toHaveBeenCalledTimes(1);
            const persisted = JSON.parse(localStorage.getItem('rosy_salon_services_v1'));
            expect(persisted).toHaveLength(INITIAL_SERVICES_SEED.length);
            expect(persisted.find((s) => s.id === 'servico-01-corte').price).toBe(45);
        });

        it('não trava o modal em Salvando... se o Firestore demorar além do timeout', async () => {
            vi.useFakeTimers({ shouldAdvanceTime: true });
            mockSetDoc.mockImplementation(() => new Promise(() => {}));

            window.location.hash = '#/admin';
            render(<App />);

            act(() => {
                authCallback?.({
                    email: 'rosy.real@gmail.com',
                    isAnonymous: false,
                    providerData: [{ providerId: 'google.com' }],
                });
            });

            const corteRow = await screen.findByText('Corte');
            fireEvent.click(within(corteRow.closest('tr')).getByRole('button', { name: /editar/i }));

            const modalForm = screen.getByText('Editar Serviço').closest('div').parentElement.parentElement;
            const modalName = within(modalForm).getByPlaceholderText('Ex: Hidratação + Escova');
            fireEvent.change(modalName, { target: { value: 'Corte Bordado' } });
            fireEvent.click(within(modalForm).getByRole('button', { name: /^salvar$/i }));

            expect(screen.getByRole('button', { name: /salvando/i })).toBeDisabled();

            await act(async () => {
                await vi.advanceTimersByTimeAsync(15100);
            });

            await waitFor(() => {
                expect(screen.queryByText('Editar Serviço')).not.toBeInTheDocument();
            });
            expect(screen.getByText('Corte Bordado')).toBeInTheDocument();
        });

        it('restaura os 10 serviços originais em lote via Painel Admin', async () => {
            mockOnSnapshot.mockImplementation(() => vi.fn());
            localStorage.setItem(
                'rosy_salon_services_v1',
                JSON.stringify([INITIAL_SERVICES_SEED[0]])
            );
            window.location.hash = '#/admin';
            const user = userEvent.setup();

            render(<App />);

            act(() => {
                authCallback?.({
                    email: 'rosy.real@gmail.com',
                    isAnonymous: false,
                    providerData: [{ providerId: 'google.com' }],
                });
            });

            expect(await screen.findByText('Corte')).toBeInTheDocument();
            expect(screen.queryByText('Luzes')).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /2\. reajuste em lote/i }));
            await user.click(screen.getByRole('button', { name: /restaurar os 10 serviços/i }));
            await user.click(screen.getByRole('button', { name: /restaurar agora/i }));

            await waitFor(() => {
                expect(mockWriteBatch).toHaveBeenCalledTimes(1);
                expect(mockBatchSet).toHaveBeenCalledTimes(10);
                expect(mockBatchCommit).toHaveBeenCalledTimes(1);
            });

            await user.click(screen.getByRole('button', { name: /1\. preços & serviços/i }));
            expect(screen.getByText('Luzes')).toBeInTheDocument();
        });

        it('não perde os outros 9 serviços ao editar 1 serviço quando o Firestore estava vazio ou emite hasPendingWrites parcial', async () => {
            mockOnSnapshot.mockImplementation((ref, maybeOptionsOrCb, maybeCb) => {
                const cb = typeof maybeOptionsOrCb === 'function' ? maybeOptionsOrCb : maybeCb;
                if (ref?.path?.endsWith('salon_services') && cb) {
                    servicesSnapshotCallback = cb;
                    cb({
                        empty: true,
                        metadata: { fromCache: true, hasPendingWrites: false },
                        docs: [],
                    });
                }
                return vi.fn();
            });

            window.location.hash = '#/admin';
            const user = userEvent.setup();
            render(<App />);

            act(() => {
                authCallback?.({
                    email: 'rosy.real@gmail.com',
                    isAnonymous: false,
                    providerData: [{ providerId: 'google.com' }],
                });
            });

            const corteText = await screen.findByText('Corte');
            expect(screen.getByText('Luzes')).toBeInTheDocument();

            await user.click(within(corteText.closest('tr')).getByRole('button', { name: /editar/i }));
            const modalForm = screen.getByText('Editar Serviço').closest('div').parentElement.parentElement;
            const urlInput = within(modalForm).getByPlaceholderText(/cole aqui o link de uma imagem da internet/i);
            await user.type(urlInput, 'https://exemplo.com/foto-nova.jpg');
            await user.click(within(modalForm).getByRole('button', { name: /^salvar$/i }));

            // Simula o Firestore disparando snapshot local pendente (hasPendingWrites: true) apenas com o 1 serviço editado
            act(() => {
                servicesSnapshotCallback?.({
                    empty: false,
                    metadata: { fromCache: true, hasPendingWrites: true },
                    docs: [
                        {
                            id: 'servico-01-corte',
                            data: () => ({
                                ...INITIAL_SERVICES_SEED[0],
                                imageUrl: 'https://exemplo.com/foto-nova.jpg',
                            }),
                        },
                    ],
                });
            });

            // Todos os 10 serviços devem continuar na tela e no localStorage, e o lote completo foi enviado
            expect(screen.getByText('Corte')).toBeInTheDocument();
            expect(screen.getByText('Hidratação')).toBeInTheDocument();
            expect(screen.getByText('Luzes')).toBeInTheDocument();
            expect(mockWriteBatch).toHaveBeenCalled();
            expect(mockBatchSet).toHaveBeenCalledTimes(10);
            expect(mockBatchCommit).toHaveBeenCalled();

            const persisted = JSON.parse(localStorage.getItem('rosy_salon_services_v1'));
            expect(persisted).toHaveLength(10);
            expect(persisted.find((s) => s.id === 'servico-01-corte').imageUrl).toBe('https://exemplo.com/foto-nova.jpg');
        });

        it('exibe erro claro quando Firestore recusa gravação de imagem (permission-denied) e salva corretamente quando permitido', async () => {
            mockSetDoc.mockRejectedValueOnce({ code: 'permission-denied', message: 'Missing or insufficient permissions.' });
            window.location.hash = '#/admin';
            const user = userEvent.setup();
            render(<App />);

            act(() => {
                authCallback?.({
                    email: 'rosy.real@gmail.com',
                    isAnonymous: false,
                    providerData: [{ providerId: 'google.com' }],
                });
            });

            const corteText = await screen.findByText('Corte');
            await user.click(within(corteText.closest('tr')).getByRole('button', { name: /editar/i }));
            const modalForm = screen.getByText('Editar Serviço').closest('div').parentElement.parentElement;
            const urlInput = within(modalForm).getByPlaceholderText(/cole aqui o link de uma imagem da internet/i);
            await user.type(urlInput, 'https://exemplo.com/foto-bloqueada.jpg');
            await user.click(within(modalForm).getByRole('button', { name: /^salvar$/i }));

            expect(
                await screen.findByText('Erro no Firebase: permissão negada nas regras do Firestore.')
            ).toBeInTheDocument();

            mockSetDoc.mockResolvedValueOnce();
            await user.click(within(screen.getByText('Corte').closest('tr')).getByRole('button', { name: /editar/i }));
            const modalForm2 = screen.getByText('Editar Serviço').closest('div').parentElement.parentElement;
            const urlInput2 = within(modalForm2).getByPlaceholderText(/cole aqui o link de uma imagem da internet/i);
            await user.clear(urlInput2);
            await user.type(urlInput2, 'https://exemplo.com/foto-salva-firebase.jpg');
            await user.click(within(modalForm2).getByRole('button', { name: /^salvar$/i }));

            expect(await screen.findByText('Alterações salvas!')).toBeInTheDocument();
            expect(await screen.findByText(/Nuvem Firebase conectada:/i)).toBeInTheDocument();
            expect(mockSetDoc).toHaveBeenLastCalledWith(
                expect.objectContaining({ id: 'servico-01-corte' }),
                expect.objectContaining({ imageUrl: 'https://exemplo.com/foto-salva-firebase.jpg' }),
                { merge: true }
            );
        });

        it('exibe alerta persistente no painel quando leitura no Firestore é bloqueada nas regras', async () => {
            mockOnSnapshot.mockImplementation((ref, maybeOptionsOrCb, maybeCb, maybeErrCb) => {
                const errCb = typeof maybeOptionsOrCb === 'function' ? maybeCb : maybeErrCb;
                if (ref?.path?.endsWith('salon_services') && errCb) {
                    errCb({ code: 'permission-denied', message: 'Missing or insufficient permissions.' });
                }
                return vi.fn();
            });

            window.location.hash = '#/admin';
            render(<App />);

            act(() => {
                authCallback?.({
                    email: 'rosy.real@gmail.com',
                    isAnonymous: false,
                    providerData: [{ providerId: 'google.com' }],
                });
            });

            expect(await screen.findByText(/Sincronização com a nuvem falhou/i)).toBeInTheDocument();
            expect(screen.getByText(/Leitura bloqueada nas Regras do Firestore/i)).toBeInTheDocument();
        });
    });
});
