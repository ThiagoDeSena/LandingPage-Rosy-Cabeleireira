import { useState, useEffect, useRef } from 'react';
import { getRedirectResult, onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch } from 'firebase/firestore';
import { CheckCircle2, X } from 'lucide-react';
import { auth, db, appId, firebaseProjectId, isAuthorizedAdminEmail } from './config/firebase';
import { BRAND_CONFIG, INITIAL_SERVICES_SEED } from './utils/constants';
import PublicLanding from './pages/PublicLanding';
import AdminPortal from './pages/AdminPortal';

const STORAGE_KEYS = {
  SERVICES: 'rosy_salon_services_v1',
  SETTINGS: 'rosy_salon_settings_v1',
};

const normalizeServices = (list) =>
  (list || []).map((item, idx) => ({
    ...item,
    id: item.id || item.seedId || `servico-${idx + 1}`,
  }));

const sanitizeForFirestore = (obj) =>
  Object.fromEntries(Object.entries(obj || {}).filter(([, value]) => value !== undefined));

const syncAllServicesBatch = (listToSync) => {
  const batch = writeBatch(db);
  for (const item of listToSync) {
    const docId = item.id || item.seedId;
    batch.set(
      doc(db, 'artifacts', appId, 'public', 'data', 'salon_services', docId),
      sanitizeForFirestore({ ...item, id: docId }),
      { merge: true }
    );
  }
  return batch.commit();
};

export default function App() {
  const [user, setUser] = useState(null);
  const [isLoadingData, setIsLoadingData] = useState(false);

  const [services, setServices] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SERVICES);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return normalizeServices(parsed);
        }
      }
    } catch (e) {
      console.warn('Erro ao ler serviços do localStorage:', e);
    }
    return normalizeServices(INITIAL_SERVICES_SEED);
  });

  const [salonSettings, setSalonSettings] = useState(() => {
    const defaultSettings = {
      promoBannerText: 'Preços acessíveis e promoções frequentes para cuidar da sua beleza e bem-estar!',
      whatsappNumber: BRAND_CONFIG.whatsappNumber,
    };
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (saved) {
        const parsed = JSON.parse(saved);
        delete parsed.adminEmail;
        delete parsed.adminPin;
        return { ...defaultSettings, ...parsed };
      }
    } catch (e) {
      console.warn('Erro ao ler configurações do localStorage:', e);
    }
    return defaultSettings;
  });

  const [currentRoute, setCurrentRoute] = useState(() => window.location.hash === '#/admin' ? 'admin' : 'public');
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);
  const [toast, setToast] = useState(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState(() => ({
    state: db ? 'connecting' : 'unconfigured',
    projectId: firebaseProjectId || '',
    docCount: 0,
    errorMessage: db
      ? ''
      : 'Variáveis VITE_FIREBASE_* ausentes no build (configure na Vercel e faça Redeploy).',
  }));
  const servicesRef = useRef(services);
  const serverDocIdsRef = useRef(new Set());
  const isSeedingRef = useRef(false);

  useEffect(() => {
    servicesRef.current = services;
    try {
      localStorage.setItem(STORAGE_KEYS.SERVICES, JSON.stringify(services));
    } catch (e) {
      console.warn('Não foi possível salvar serviços no localStorage:', e);
    }
  }, [services]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(salonSettings));
    } catch (e) {
      console.warn('Não foi possível salvar configurações no localStorage:', e);
    }
  }, [salonSettings]);

  const showToast = (message, type = 'success') => {
    setToast({ message, type, id: Date.now() });
  };

  useEffect(() => {
    if (!toast) return;
    const duration = toast.type === 'error' ? 8000 : 4000;
    const timer = setTimeout(() => setToast(null), duration);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const handleHashChange = () => setCurrentRoute(window.location.hash === '#/admin' ? 'admin' : 'public');
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const navigateTo = (route) => {
    setCurrentRoute(route);
    window.location.hash = route === 'admin' ? '#/admin' : '#/';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!auth) return;
    let isMounted = true;

    getRedirectResult(auth)
      .then(async (result) => {
        if (!isMounted || !result?.user) return;
        const userEmail = result.user.email || '';
        if (isAuthorizedAdminEmail(userEmail)) {
          setIsAdminAuthenticated(true);
          setCurrentRoute('admin');
          window.location.hash = '#/admin';
          showToast('Bem-vinda ao Painel Administrativo, Rosy!');
        } else {
          await signOut(auth);
          setIsAdminAuthenticated(false);
          showToast(`Acesso negado. O e-mail ${userEmail} não tem permissão de administrador.`, 'error');
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Erro no retorno do login Google:', err);
        showToast('Ocorreu um erro ao concluir o login com Google. Tente novamente.', 'error');
      });

    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (!isMounted) return;
      const isGoogleUser = Boolean(
        currentUser?.providerData?.some((provider) => provider.providerId === 'google.com')
      );
      const isAuthorizedUser = Boolean(
        currentUser &&
        !currentUser.isAnonymous &&
        (!isGoogleUser || isAuthorizedAdminEmail(currentUser.email))
      );
      setUser(isAuthorizedUser ? currentUser : null);
      setIsAdminAuthenticated(isAuthorizedUser);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!db) return;
    const servicesColRef = collection(db, 'artifacts', appId, 'public', 'data', 'salon_services');
    const settingsDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'salon_settings', 'config');

    const unsubscribeServices = onSnapshot(
      servicesColRef,
      { includeMetadataChanges: true },
      async (snapshot) => {
        if (snapshot.metadata?.hasPendingWrites) {
          return;
        }

        if (snapshot.empty) {
          serverDocIdsRef.current = new Set();
          if (user && !isSeedingRef.current && !snapshot.metadata?.fromCache) {
            isSeedingRef.current = true;
            try {
              const now = new Date().toISOString();
              const sourceList = (servicesRef.current.length > 0
                ? servicesRef.current
                : normalizeServices(INITIAL_SERVICES_SEED)
              ).map((item) => ({ ...item, updatedAt: item.updatedAt || now }));
              await syncAllServicesBatch(sourceList);
              serverDocIdsRef.current = new Set(sourceList.map((s) => s.id));
              setCloudSyncStatus({
                state: 'synced',
                projectId: firebaseProjectId || '',
                docCount: sourceList.length,
                errorMessage: '',
              });
            } catch (seedError) {
              console.error('Erro ao popular serviços iniciais:', seedError);
              setCloudSyncStatus({
                state: 'error',
                projectId: firebaseProjectId || '',
                docCount: 0,
                errorMessage:
                  seedError?.code === 'permission-denied'
                    ? 'Permissão negada ao gravar no Firestore (verifique as Regras no Firebase Console).'
                    : seedError?.message || 'Erro ao gravar catálogo inicial no Firestore.',
              });
            } finally {
              isSeedingRef.current = false;
            }
          } else if (!snapshot.metadata?.fromCache) {
            setCloudSyncStatus({
              state: 'empty',
              projectId: firebaseProjectId || '',
              docCount: 0,
              errorMessage: 'Coleção ainda vazia no Firestore.',
            });
          }
        } else {
          if (snapshot.metadata?.fromCache && snapshot.docs.length < servicesRef.current.length) {
            setIsLoadingData(false);
            return;
          }
          serverDocIdsRef.current = new Set(snapshot.docs.map((d) => d.id));
          const loadedServices = snapshot.docs.map((d) => ({ ...d.data(), id: d.id }));
          loadedServices.sort((a, b) => (a.order || 99) - (b.order || 99));
          setServices(normalizeServices(loadedServices));
          if (!snapshot.metadata?.fromCache) {
            setCloudSyncStatus({
              state: 'synced',
              projectId: firebaseProjectId || '',
              docCount: loadedServices.length,
              errorMessage: '',
            });
          }
        }
        setIsLoadingData(false);
      },
      (error) => {
        console.warn('Catálogo de serviços (Firestore):', error.message);
        setCloudSyncStatus({
          state: 'error',
          projectId: firebaseProjectId || '',
          docCount: 0,
          errorMessage:
            error?.code === 'permission-denied'
              ? 'Leitura bloqueada nas Regras do Firestore (libere allow read: if true;).'
              : error?.message || 'Falha ao ler catálogo do Firestore.',
        });
        setIsLoadingData(false);
      }
    );

    const unsubscribeSettings = onSnapshot(settingsDocRef, (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        delete data.adminPin;
        delete data.adminEmail;
        setSalonSettings((prev) => ({ ...prev, ...data }));
      }
    }, (error) => {
      console.warn('Configurações do salão (Firestore):', error.message);
    });

    return () => { unsubscribeServices(); unsubscribeSettings(); };
  }, [user]);

  const persistToFirestore = async (buildWritePromise, contextLabel, timeoutMs = 15000) => {
    const activeUser = user || auth?.currentUser;
    if (!db || !activeUser) return { status: 'local-only' };
    let timeoutId;
    try {
      await Promise.race([
        buildWritePromise(),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('FIREBASE_TIMEOUT')), timeoutMs);
        }),
      ]);
      return { status: 'synced' };
    } catch (err) {
      if (err?.message === 'FIREBASE_TIMEOUT') {
        console.warn(`${contextLabel}: Firestore demorou para responder (salvo localmente).`);
        return { status: 'timeout', error: err };
      }
      console.error(`${contextLabel}:`, err);
      return { status: 'error', error: err };
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const notifySyncResult = (result, successMessage) => {
    if (result.status === 'local-only') {
      const msg = !db
        ? 'Firebase não configurado neste build (verifique as variáveis na Vercel).'
        : 'Sessão do Firebase não conectada. Faça login novamente.';
      setCloudSyncStatus({
        state: 'error',
        projectId: firebaseProjectId || '',
        docCount: serverDocIdsRef.current.size,
        errorMessage: msg,
      });
      showToast('Salvo apenas localmente (sessão do Firebase não conectada).', 'error');
    } else if (result.status === 'error') {
      const code = result.error?.code || '';
      const friendlyError =
        code === 'permission-denied'
          ? 'Permissão negada nas regras do Firestore.'
          : code === 'invalid-argument' || code === 'resource-exhausted'
            ? 'Foto/dados excederam o limite do documento.'
            : result.error?.message || `Erro ao sincronizar (${code || 'desconhecido'}).`;

      setCloudSyncStatus({
        state: 'error',
        projectId: firebaseProjectId || '',
        docCount: serverDocIdsRef.current.size,
        errorMessage: friendlyError,
      });

      if (code === 'permission-denied') {
        showToast('Erro no Firebase: permissão negada nas regras do Firestore.', 'error');
      } else if (code === 'invalid-argument' || code === 'resource-exhausted') {
        showToast('Erro no Firebase: foto/dados excederam o limite do documento.', 'error');
      } else {
        showToast(`Salvo localmente, mas houve erro ao sincronizar com o Firebase (${code || 'erro'}).`, 'error');
      }
    } else if (result.status === 'timeout') {
      setCloudSyncStatus({
        state: 'error',
        projectId: firebaseProjectId || '',
        docCount: serverDocIdsRef.current.size,
        errorMessage: 'Firestore não respondeu em 15s (verifique VITE_FIREBASE_PROJECT_ID e conexão).',
      });
      showToast(`${successMessage} (Sincronização com Firebase pendente)`, 'info');
    } else {
      setCloudSyncStatus({
        state: 'synced',
        projectId: firebaseProjectId || '',
        docCount: Math.max(serverDocIdsRef.current.size, servicesRef.current.length),
        errorMessage: '',
      });
      showToast(successMessage);
    }
  };

  const salonRepository = {
    async createService(serviceData) {
      const newId = `servico-${Date.now()}`;
      const newService = sanitizeForFirestore({
        ...serviceData,
        id: newId,
        seedId: newId,
        price: Number(serviceData.price) || 0,
        order: Number(serviceData.order) || servicesRef.current.length + 1,
        updatedAt: new Date().toISOString(),
      });

      const nextServices = [...servicesRef.current, newService];
      setServices(nextServices);

      const shouldSyncAll = serverDocIdsRef.current.size === 0 && nextServices.length > 1;
      const result = await persistToFirestore(
        () =>
          shouldSyncAll
            ? syncAllServicesBatch(nextServices)
            : setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'salon_services', newId), newService),
        'Erro ao salvar novo serviço no Firebase'
      );
      if (result.status === 'synced') {
        if (shouldSyncAll) {
          serverDocIdsRef.current = new Set(nextServices.map((s) => s.id));
        } else {
          serverDocIdsRef.current.add(newId);
        }
      }
      notifySyncResult(result, `Serviço "${serviceData.name}" adicionado com sucesso!`);
    },

    async updateService(id, updatedFields) {
      if (!id) return;
      const currentList = servicesRef.current;
      const existingService = currentList.find((s) => s.id === id);
      const normalizedUpdates = sanitizeForFirestore({
        ...updatedFields,
        ...(updatedFields.price !== undefined ? { price: Number(updatedFields.price) } : {}),
        id,
        updatedAt: new Date().toISOString(),
      });

      const nextServices = currentList.map((s) =>
        s.id === id ? { ...s, ...normalizedUpdates } : s
      );
      setServices(nextServices);

      const payloadToPersist = sanitizeForFirestore(
        existingService ? { ...existingService, ...normalizedUpdates } : normalizedUpdates
      );

      const shouldSyncAll = serverDocIdsRef.current.size === 0 && nextServices.length > 1;
      const result = await persistToFirestore(
        () =>
          shouldSyncAll
            ? syncAllServicesBatch(nextServices)
            : setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'salon_services', id), payloadToPersist, { merge: true }),
        'Erro ao atualizar serviço no Firebase'
      );
      if (result.status === 'synced') {
        if (shouldSyncAll) {
          serverDocIdsRef.current = new Set(nextServices.map((s) => s.id));
        } else {
          serverDocIdsRef.current.add(id);
        }
      }
      notifySyncResult(result, 'Alterações salvas!');
    },

    async deleteService(id, name) {
      if (!id) return;
      setServices((prev) => prev.filter((s) => s.id !== id));

      const result = await persistToFirestore(
        () => deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'salon_services', id)),
        'Erro ao remover serviço no Firebase'
      );
      if (result.status === 'synced') {
        serverDocIdsRef.current.delete(id);
      }
      if (result.status === 'error' || result.status === 'local-only') {
        showToast(`"${name}" removido localmente, mas houve erro no Firebase.`, 'error');
      } else {
        showToast(`Serviço "${name}" removido.`, 'info');
      }
    },

    async restoreDefaultCatalog() {
      const restored = normalizeServices(INITIAL_SERVICES_SEED).map((item) => ({
        ...item,
        updatedAt: new Date().toISOString(),
      }));
      setServices(restored);

      const commitRestore = () => {
        const batch = writeBatch(db);
        for (const item of restored) {
          batch.set(doc(db, 'artifacts', appId, 'public', 'data', 'salon_services', item.id), sanitizeForFirestore(item));
        }
        return batch.commit();
      };

      const result = await persistToFirestore(
        () => commitRestore(),
        'Erro ao restaurar catálogo no Firebase'
      );
      if (result.status === 'synced') {
        serverDocIdsRef.current = new Set(restored.map((item) => item.id));
      }
      notifySyncResult(result, 'Catálogo padrão restaurado com sucesso!');
    },

    async applyBulkPercentageAdjustment(percentage) {
      const factor = 1 + Number(percentage) / 100;
      const now = new Date().toISOString();
      const updatedList = servicesRef.current.map((s) => ({
        ...s,
        price: Math.round(Number(s.price) * factor),
        updatedAt: now,
      }));

      setServices(updatedList);

      const commitBulk = () => {
        const batch = writeBatch(db);
        for (const s of updatedList) {
          batch.set(doc(db, 'artifacts', appId, 'public', 'data', 'salon_services', s.id), sanitizeForFirestore(s), { merge: true });
        }
        return batch.commit();
      };

      const result = await persistToFirestore(
        () => commitBulk(),
        'Erro ao aplicar reajuste no Firebase'
      );
      notifySyncResult(result, `Reajuste de ${percentage}% aplicado!`);
    },

    async saveSettings(newSettings) {
      setSalonSettings((prev) => ({ ...prev, ...newSettings }));

      const result = await persistToFirestore(
        () => setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'salon_settings', 'config'), sanitizeForFirestore(newSettings), { merge: true }),
        'Erro ao salvar configurações no Firebase'
      );
      notifySyncResult(result, 'Configurações atualizadas!');
    },
  };

  return (
    <div className="min-h-screen bg-[#1f1e1f] text-white font-sans selection:bg-[#F23030] selection:text-white">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Playfair+Display:ital,wght@0,500;0,600;0,700;0,800;1,400&display=swap');
        .font-serif { font-family: 'Playfair Display', Georgia, serif; }
        .font-sans { font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; }
        html { scroll-behavior: smooth; }
      `}</style>

      {toast && (
        <div className="fixed top-20 right-4 z-[100] max-w-sm animate-bounce">
          <div className={`flex items-center gap-3 px-4 py-3 rounded-xl shadow-2xl border backdrop-blur-md ${toast.type === 'error' ? 'bg-red-950/95 border-red-500 text-red-100' : 'bg-zinc-900/95 border-[#F23030] text-white'}`}>
            <CheckCircle2 className="w-5 h-5 text-[#F23030] shrink-0" />
            <p className="text-sm font-medium">{toast.message}</p>
            <button onClick={() => setToast(null)} className="ml-auto text-zinc-400 hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>
      )}

      {currentRoute === 'admin' ? (
        <AdminPortal services={services} isLoadingData={isLoadingData} salonSettings={salonSettings} isAdminAuthenticated={isAdminAuthenticated} setIsAdminAuthenticated={setIsAdminAuthenticated} salonRepository={salonRepository} onNavigatePublic={() => navigateTo('public')} showToast={showToast} cloudSyncStatus={cloudSyncStatus} />
      ) : (
        <PublicLanding services={services} isLoadingData={isLoadingData} salonSettings={salonSettings} onNavigateAdmin={() => navigateTo('admin')} isAdminAuthenticated={isAdminAuthenticated} />
      )}
    </div>
  );
}
