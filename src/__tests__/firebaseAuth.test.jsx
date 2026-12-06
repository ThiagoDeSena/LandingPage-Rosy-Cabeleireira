import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mockSignInWithEmailAndPassword, mockSignInWithPopup, mockSignInWithRedirect, mockSignOut } = vi.hoisted(() => ({
    mockSignInWithEmailAndPassword: vi.fn(),
    mockSignInWithPopup: vi.fn(),
    mockSignInWithRedirect: vi.fn(),
    mockSignOut: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
    getAuth: vi.fn(() => ({ name: 'mock-auth' })),
    GoogleAuthProvider: vi.fn(function MockGoogleProvider() {
        this.setCustomParameters = vi.fn();
    }),
    signInWithEmailAndPassword: mockSignInWithEmailAndPassword,
    signInWithPopup: mockSignInWithPopup,
    signInWithRedirect: mockSignInWithRedirect,
    signOut: mockSignOut,
}));

vi.mock('firebase/app', () => ({
    initializeApp: vi.fn(() => ({ name: 'mock-app' })),
    getApps: vi.fn(() => [{ name: 'mock-app' }]),
}));

vi.mock('firebase/firestore', () => ({
    getFirestore: vi.fn(() => ({ name: 'mock-db' })),
}));

import { isAuthorizedAdminEmail } from '../config/firebase';
import AdminPortal from '../pages/AdminPortal';
import { INITIAL_SERVICES_SEED } from '../utils/constants';

describe('Autenticação e Autorização', () => {
    const baseProps = () => ({
        services: INITIAL_SERVICES_SEED,
        salonSettings: {
            promoBannerText: 'Promoção',
            whatsappNumber: '5585986344404',
        },
        isAdminAuthenticated: false,
        setIsAdminAuthenticated: vi.fn(),
        salonRepository: {
            createService: vi.fn(),
            updateService: vi.fn(),
            deleteService: vi.fn(),
            restoreDefaultCatalog: vi.fn(),
            applyBulkPercentageAdjustment: vi.fn(),
            saveSettings: vi.fn(),
        },
        onNavigatePublic: vi.fn(),
        showToast: vi.fn(),
    });

    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv('VITE_ADMIN_EMAIL', 'rosy.admin@gmail.com, socio@gmail.com');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    describe('isAuthorizedAdminEmail', () => {
        it('retorna false quando o e-mail está vazio ou indefinido', () => {
            expect(isAuthorizedAdminEmail('')).toBe(false);
            expect(isAuthorizedAdminEmail(null)).toBe(false);
            expect(isAuthorizedAdminEmail(undefined)).toBe(false);
        });

        it('aceita múltiplos e-mails separados por vírgula ignorando espaços, aspas e maiúsculas', () => {
            expect(isAuthorizedAdminEmail('rosy.admin@gmail.com')).toBe(true);
            expect(isAuthorizedAdminEmail('  SOCIO@GMAIL.COM  ')).toBe(true);
            expect(isAuthorizedAdminEmail('intruso@gmail.com')).toBe(false);

            vi.stubEnv('VITE_ADMIN_EMAIL', '"com.aspas@gmail.com", \'outra@gmail.com\'');
            expect(isAuthorizedAdminEmail('com.aspas@gmail.com')).toBe(true);
            expect(isAuthorizedAdminEmail('outra@gmail.com')).toBe(true);
        });

        it('não quebra e retorna false quando VITE_ADMIN_EMAIL e fallback estão vazios ou undefined', () => {
            vi.stubEnv('VITE_ADMIN_EMAIL', '');
            expect(isAuthorizedAdminEmail('qualquer@gmail.com')).toBe(false);
            expect(isAuthorizedAdminEmail('qualquer@gmail.com', undefined)).toBe(false);
        });

        it('usa o fallbackEmail quando VITE_ADMIN_EMAIL está vazio', () => {
            vi.stubEnv('VITE_ADMIN_EMAIL', '');
            expect(isAuthorizedAdminEmail('reserva@gmail.com', 'reserva@gmail.com')).toBe(true);
            expect(isAuthorizedAdminEmail('outro@gmail.com', 'reserva@gmail.com')).toBe(false);
        });
    });

    describe('AdminPortal - Fluxo de Login e Segurança', () => {
        it('realiza login por e-mail/senha, limpa a senha e autentica o admin', async () => {
            mockSignInWithEmailAndPassword.mockResolvedValueOnce({ user: { email: 'rosy.admin@gmail.com' } });
            const props = baseProps();
            const user = userEvent.setup();

            render(<AdminPortal {...props} />);

            const emailInput = screen.getByPlaceholderText('exemplo@email.com');
            const passwordInput = screen.getByPlaceholderText('••••••••');

            await user.type(emailInput, 'rosy.admin@gmail.com');
            await user.type(passwordInput, 'MinhaSenhaForte123');
            await user.click(screen.getByRole('button', { name: /entrar no painel admin/i }));

            await waitFor(() => {
                expect(mockSignInWithEmailAndPassword).toHaveBeenCalledWith(
                    expect.anything(),
                    'rosy.admin@gmail.com',
                    'MinhaSenhaForte123'
                );
            });
            expect(props.setIsAdminAuthenticated).toHaveBeenCalledWith(true);
            expect(props.showToast).toHaveBeenCalledWith('Bem-vinda ao Painel Administrativo, Rosy!');
            expect(passwordInput).toHaveValue('');
        });

        it('exibe erro ao falhar login e limpa o erro quando o usuário foca ou digita nos inputs', async () => {
            mockSignInWithEmailAndPassword.mockRejectedValueOnce(new Error('auth/wrong-password'));
            const props = baseProps();
            const user = userEvent.setup();

            render(<AdminPortal {...props} />);

            const emailInput = screen.getByPlaceholderText('exemplo@email.com');
            const passwordInput = screen.getByPlaceholderText('••••••••');

            await user.type(emailInput, 'rosy.admin@gmail.com');
            await user.type(passwordInput, 'errada');
            await user.click(screen.getByRole('button', { name: /entrar no painel admin/i }));

            expect(await screen.findByText('E-mail ou senha incorretos. Tente novamente.')).toBeInTheDocument();
            expect(props.setIsAdminAuthenticated).not.toHaveBeenCalled();

            fireEvent.focus(passwordInput);
            expect(screen.queryByText('E-mail ou senha incorretos. Tente novamente.')).not.toBeInTheDocument();
        });

        it('alterna visibilidade da senha ao clicar no ícone de olho', async () => {
            const props = baseProps();
            const user = userEvent.setup();

            render(<AdminPortal {...props} />);

            const passwordInput = screen.getByPlaceholderText('••••••••');
            expect(passwordInput).toHaveAttribute('type', 'password');

            await user.click(screen.getByTitle('Ver senha'));
            expect(passwordInput).toHaveAttribute('type', 'text');

            await user.click(screen.getByTitle('Ocultar senha'));
            expect(passwordInput).toHaveAttribute('type', 'password');
        });

        it('autentica via Google quando o e-mail está na lista autorizada', async () => {
            mockSignInWithPopup.mockResolvedValueOnce({ user: { email: 'SOCIO@GMAIL.COM' } });
            const props = baseProps();
            const user = userEvent.setup();

            render(<AdminPortal {...props} />);

            await user.click(screen.getByRole('button', { name: /entrar com o google/i }));

            await waitFor(() => {
                expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);
                expect(props.setIsAdminAuthenticated).toHaveBeenCalledWith(true);
            });
            expect(mockSignOut).not.toHaveBeenCalled();
        });

        it('nega acesso e faz signOut imediato quando o e-mail Google não é autorizado', async () => {
            mockSignInWithPopup.mockResolvedValueOnce({ user: { email: 'curioso@gmail.com' } });
            mockSignOut.mockResolvedValueOnce();
            const props = baseProps();
            const user = userEvent.setup();

            render(<AdminPortal {...props} />);

            await user.click(screen.getByRole('button', { name: /entrar com o google/i }));

            expect(
                await screen.findByText('Acesso negado. O e-mail curioso@gmail.com não tem permissão de administrador.')
            ).toBeInTheDocument();
            expect(mockSignOut).toHaveBeenCalledTimes(1);
            expect(props.setIsAdminAuthenticated).toHaveBeenCalledWith(false);
        });

        it('faz fallback automático para signInWithRedirect quando o navegador bloqueia o pop-up (auth/popup-blocked)', async () => {
            mockSignInWithPopup.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
            mockSignInWithRedirect.mockResolvedValueOnce();
            const props = baseProps();
            const user = userEvent.setup();

            render(<AdminPortal {...props} />);

            await user.click(screen.getByRole('button', { name: /entrar com o google/i }));

            await waitFor(() => {
                expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);
                expect(mockSignInWithRedirect).toHaveBeenCalledTimes(1);
            });
            expect(screen.queryByText(/ocorreu um erro/i)).not.toBeInTheDocument();
        });

        it('executa logout no Firebase Auth e mantém a senha limpa ao voltar ao login', async () => {
            mockSignInWithEmailAndPassword.mockResolvedValueOnce({ user: { email: 'rosy.admin@gmail.com' } });
            mockSignOut.mockResolvedValueOnce();

            const props = baseProps();
            const user = userEvent.setup();
            const { rerender } = render(<AdminPortal {...props} />);

            await user.type(screen.getByPlaceholderText('exemplo@email.com'), 'rosy.admin@gmail.com');
            await user.type(screen.getByPlaceholderText('••••••••'), 'SenhaSecreta');
            await user.click(screen.getByRole('button', { name: /entrar no painel admin/i }));

            await waitFor(() => expect(props.setIsAdminAuthenticated).toHaveBeenCalledWith(true));

            rerender(<AdminPortal {...props} isAdminAuthenticated={true} />);

            await user.click(screen.getByTitle('Sair do Modo Admin'));
            await waitFor(() => {
                expect(mockSignOut).toHaveBeenCalledTimes(1);
                expect(props.setIsAdminAuthenticated).toHaveBeenCalledWith(false);
            });

            rerender(<AdminPortal {...props} isAdminAuthenticated={false} />);
            expect(screen.getByPlaceholderText('••••••••')).toHaveValue('');
        });
    });
});
