import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ServiceFormModal from '../components/admin/ServiceFormModal';
import { SALON_IMAGE_PRESETS } from '../utils/constants';

describe('ServiceFormModal - Criação, Edição e Fotos/Imagens', () => {
    const originalFileReader = globalThis.FileReader;
    const originalImage = globalThis.Image;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;

    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        globalThis.FileReader = originalFileReader;
        globalThis.Image = originalImage;
        HTMLCanvasElement.prototype.getContext = originalGetContext;
        HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
    });

    const mockBrowserImagePipeline = ({ width = 1800, height = 900, dataUrl = 'data:image/jpeg;base64,compressedPhoto' } = {}) => {
        const drawImageMock = vi.fn();

        globalThis.FileReader = class MockFileReader {
            readAsDataURL() {
                setTimeout(() => {
                    this.onload?.({ target: { result: 'data:image/png;base64,rawPhoto' } });
                }, 0);
            }
        };

        globalThis.Image = class MockImage {
            set src(value) {
                this._src = value;
                this.width = width;
                this.height = height;
                setTimeout(() => {
                    this.onload?.();
                }, 0);
            }
            get src() {
                return this._src;
            }
        };

        HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
            drawImage: drawImageMock,
        }));
        HTMLCanvasElement.prototype.toDataURL = vi.fn(() => dataUrl);

        return { drawImageMock };
    };

    it('cria novo serviço com dados normalizados e padrão de imagem', async () => {
        const onSave = vi.fn().mockResolvedValueOnce();
        const onClose = vi.fn();
        const user = userEvent.setup();

        render(
            <ServiceFormModal
                service={{
                    name: '',
                    price: 50,
                    category: 'Tratamentos',
                    imageUrl: SALON_IMAGE_PRESETS[0].url,
                }}
                onClose={onClose}
                onSave={onSave}
            />
        );

        expect(screen.getByText('Adicionar Novo Serviço')).toBeInTheDocument();

        const nameInput = screen.getByPlaceholderText('Ex: Hidratação + Escova');
        const priceInput = screen.getByDisplayValue('50');

        await user.type(nameInput, '  Selagem Térmica  ');
        await user.clear(priceInput);
        await user.type(priceInput, '120');

        await user.click(screen.getByRole('button', { name: /^salvar$/i }));

        await waitFor(() => {
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: '  Selagem Térmica  ',
                    price: 120,
                    category: 'Tratamentos',
                    whatsappKey: 'Selagem Térmica',
                    imageUrl: SALON_IMAGE_PRESETS[0].url,
                    active: true,
                    featured: false,
                })
            );
        });
    });

    it('edita um serviço existente e preserva imagem própria em base64', async () => {
        const onSave = vi.fn().mockResolvedValueOnce();
        const user = userEvent.setup();

        render(
            <ServiceFormModal
                service={{
                    id: 'servico-04-botox',
                    name: 'Botox',
                    price: 80,
                    category: 'Alisamento & Redução',
                    whatsappKey: 'Botox',
                    imageUrl: 'data:image/jpeg;base64,fotoExistente',
                    active: true,
                    featured: true,
                }}
                onClose={vi.fn()}
                onSave={onSave}
            />
        );

        expect(screen.getByText('Editar Serviço')).toBeInTheDocument();
        expect(screen.getByText('Foto Própria')).toBeInTheDocument();
        expect(screen.getByText(/Foto selecionada: Foto enviada do aparelho/i)).toBeInTheDocument();

        const priceInput = screen.getByDisplayValue('80');
        await user.clear(priceInput);
        await user.type(priceInput, '95');

        await user.click(screen.getByRole('button', { name: /^salvar$/i }));

        await waitFor(() => {
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'Botox',
                    price: 95,
                    imageUrl: 'data:image/jpeg;base64,fotoExistente',
                    featured: true,
                })
            );
        });
    });

    it('mostra Salvando... durante o envio e libera o botão mesmo se onSave falhar', async () => {
        let rejectSave;
        const onSave = vi.fn(
            () =>
                new Promise((_, reject) => {
                    rejectSave = reject;
                })
        );
        const user = userEvent.setup();

        render(
            <ServiceFormModal
                service={{ id: 'srv-1', name: 'Corte', price: 30 }}
                onClose={vi.fn()}
                onSave={onSave}
            />
        );

        const submitButton = screen.getByRole('button', { name: /^salvar$/i });
        const clickPromise = user.click(submitButton);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /salvando/i })).toBeDisabled();
        });

        rejectSave(new Error('Falha simulada'));
        await clickPromise;

        expect(await screen.findByText('Não foi possível salvar o serviço. Tente novamente.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^salvar$/i })).toBeEnabled();
    });

    it('rejeita arquivo que não seja imagem e exibe mensagem de erro', () => {
        const { container } = render(
            <ServiceFormModal
                service={{ name: 'Corte', price: 30 }}
                onClose={vi.fn()}
                onSave={vi.fn()}
            />
        );

        const fileInput = container.querySelector('input[type="file"]');
        const invalidFile = new File(['conteudo'], 'documento.pdf', { type: 'application/pdf' });

        fireEvent.change(fileInput, { target: { files: [invalidFile] } });

        expect(
            screen.getByText('Por favor, selecione um arquivo de imagem válido (JPG, PNG, WEBP).')
        ).toBeInTheDocument();
    });

    it('comprime foto enviada pela proprietária e permite remover ou trocar por URL opcional', async () => {
        const { drawImageMock } = mockBrowserImagePipeline({
            width: 1800,
            height: 900,
            dataUrl: 'data:image/jpeg;base64,fotoComprimidaCliente',
        });
        const onSave = vi.fn().mockResolvedValueOnce();
        const user = userEvent.setup();

        const { container } = render(
            <ServiceFormModal
                service={{ name: 'Luzes', price: 300 }}
                onClose={vi.fn()}
                onSave={onSave}
            />
        );

        const fileInput = container.querySelector('input[type="file"]');
        const photoFile = new File(['img-bytes'], 'cliente-luzes.jpg', { type: 'image/jpeg' });

        fireEvent.change(fileInput, { target: { files: [photoFile] } });

        await waitFor(() => {
            expect(screen.getByText(/Foto selecionada: cliente-luzes\.jpg/i)).toBeInTheDocument();
            expect(screen.getByText('Foto Própria')).toBeInTheDocument();
        });
        expect(drawImageMock).toHaveBeenCalledWith(expect.anything(), 0, 0, 900, 450);

        await user.click(screen.getByRole('button', { name: /^salvar$/i }));
        await waitFor(() => {
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    imageUrl: 'data:image/jpeg;base64,fotoComprimidaCliente',
                })
            );
        });

        await user.click(screen.getByRole('button', { name: /remover/i }));
        expect(screen.queryByText('Foto Própria')).not.toBeInTheDocument();

        const urlInput = screen.getByPlaceholderText(/cole aqui o link de uma imagem da internet/i);
        await user.type(urlInput, 'https://exemplo.com/minha-foto.jpg');

        await user.click(screen.getByRole('button', { name: /^salvar$/i }));
        await waitFor(() => {
            expect(onSave).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    imageUrl: 'https://exemplo.com/minha-foto.jpg',
                })
            );
        });
    });

    it('permite selecionar foto modelo pronta e limpa URL opcional', async () => {
        const onSave = vi.fn().mockResolvedValueOnce();
        const user = userEvent.setup();

        render(
            <ServiceFormModal
                service={{ name: 'Escova', price: 25, imageUrl: 'https://exemplo.com/custom.jpg' }}
                onClose={vi.fn()}
                onSave={onSave}
            />
        );

        const urlInput = screen.getByPlaceholderText(/cole aqui o link de uma imagem da internet/i);
        expect(urlInput).toHaveValue('https://exemplo.com/custom.jpg');

        await user.click(screen.getByRole('button', { name: SALON_IMAGE_PRESETS[2].label }));
        expect(urlInput).toHaveValue('');

        await user.click(screen.getByRole('button', { name: /^salvar$/i }));
        await waitFor(() => {
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    imageUrl: SALON_IMAGE_PRESETS[2].url,
                })
            );
        });
    });
});
